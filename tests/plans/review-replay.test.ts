import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { homes, memberships, planEvents, planStepOrigins, searches, statePackReleases, steps } from "@/lib/db/schema";
import { adoptPlanProposal, readPlanChanges, removePlanStep, reviewPlanChange } from "@/lib/plans/review";
import * as reviewApi from "@/lib/plans/review";
import { planCopy } from "@/lib/copy/plan";
import { readStepCompletion } from "@/lib/plans/completion";
import { updateStep } from "@/lib/steps/commands";
import { saveIntake } from "@/lib/plans/intake";
import { readStepDateProposal, confirmStepDate } from "@/lib/plans/dates";
import { addressKey } from "@/lib/jurisdictions/model";
import { hash } from "@/lib/plans/proposals";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

async function changed() {
  const f = await changesFixture(), pack = f.pack();
  f.setPack({ ...pack, rules: [...pack.rules, { ...pack.rules[0], version: 2, statement: "New proposed evidence" }] });
  const view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  return { ...f, change: view.changes.find(row => row.stepId === f.step.id)! };
}
async function archivedProposal() {
  const f = await changesFixture(), original = f.pack();
  const inapplicable = { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] } } satisfies typeof original.rules[number];
  f.setPack({ ...original, release: 2, rules: [...original.rules, inapplicable] });
  let view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  const row = view.changes.find(row => row.stepId === f.step.id)!;
  expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: row.expectedReviewHash, choice: "earlier" })).toMatchObject({ ok: true });
  view = await readPlanChanges(f.people.buyer, f.search.id);
  expect(view.ok && view.proposals).toEqual([]);
  f.setPack({ ...original, release: 3, rules: [...original.rules, inapplicable, { ...original.rules[0], version: 3, statement: "New applicable work" }] });
  view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  return { ...f, proposal: view.proposals[0] };
}
async function repeatedEarlierProposal() {
  const f = await archivedProposal();
  const adopted = await adoptPlanProposal(f.people.buyer, f.search.id, { ...mutation(), contextKey: f.proposal.contextKey, semanticKey: f.proposal.semanticKey, expectedReviewHash: f.proposal.expectedReviewHash });
  if (!adopted.ok || !adopted.successorStepId) throw new Error("First adoption failed");
  const previous = f.pack(), applicable = previous.rules.find(rule => rule.version === 3)!;
  const inapplicable = { ...applicable, version: 4, appliesWhen: { eq: ["home.state", "NY"] } } satisfies typeof previous.rules[number];
  f.setPack({ ...previous, release: 4, rules: [...previous.rules, inapplicable] });
  const view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  const change = view.changes.find(row => row.stepId === adopted.successorStepId)!;
  expect(await reviewPlanChange(f.people.buyer, f.search.id, adopted.successorStepId, { ...mutation(), choice: "earlier", expectedReviewHash: change.expectedReviewHash })).toMatchObject({ ok: true });
  f.setPack({ ...previous, release: 5, rules: [...previous.rules, inapplicable, { ...applicable, version: 5, statement: "Third applicable proposal" }] });
  return { ...f, newestEarlierStepId: adopted.successorStepId };
}

describe("docs/specs/plan.md — current authorization before bound review receipts", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("checks current static household role before replay and binds a review nonce to its Step", async () => {
    const f = await changed(), input = { ...mutation(), expectedReviewHash: f.change.expectedReviewHash, choice: "keep" as const };
    expect(await reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).toMatchObject({ ok: true });
    const other = (await f.db.select().from(steps)).find(row => row.id !== f.step.id)!;
    expect(await reviewPlanChange(f.people.partner, f.search.id, other.id, input)).toEqual({ ok: false, code: "validation" });
    await f.db.update(memberships).set({ role: "realtor" }).where(and(eq(memberships.searchId, f.search.id), eq(memberships.userId, f.people.partner)));
    expect(await reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "forbidden" });
  });

  it("replays a replacement exactly without adding a successor or another event", async () => {
    const f = await changed(), input = { ...mutation(), expectedReviewHash: f.change.expectedReviewHash, choice: "replace" as const };
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input);
    expect(result).toMatchObject({ ok: true, successorStepId: expect.any(String) });
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input)).toEqual(result);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("removal rejects stale versions, then binds its recorded success to actor and command", async () => {
    const f = await changed(), current = await readStepCompletion(f.people.buyer, f.search.id, f.step.id);
    if (!current.ok) throw new Error(current.code);
    const input = { ...mutation(), expectedVersion: current.view.version };
    await updateStep(f.people.buyer, f.search.id, f.step.id, { title: "A later edit" });
    expect(await removePlanStep(f.people.buyer, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "stale_step" });
    const latest = await readStepCompletion(f.people.buyer, f.search.id, f.step.id);
    if (!latest.ok) throw new Error(latest.code);
    const accepted = { ...input, expectedVersion: latest.view.version };
    const result = await removePlanStep(f.people.buyer, f.search.id, f.step.id, accepted);
    expect(result.ok).toBe(true);
    const events = await f.db.select().from(planEvents);
    expect(await removePlanStep(f.people.buyer, f.search.id, f.step.id, input)).toEqual(result);
    expect(await removePlanStep(f.people.partner, f.search.id, f.step.id, accepted)).toEqual({ ok: false, code: "validation" });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), mutationId: input.mutationId, expectedReviewHash: f.change.expectedReviewHash, choice: "keep" })).toEqual({ ok: false, code: "validation" });
    expect(await removePlanStep(f.people.buyer, f.search.id, f.step.id, { ...accepted, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
    expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("adopts changed Earlier work once and replays after context inactivity without touching either Step", async () => {
    const f = await archivedProposal(), { proposal } = f;
    const input = { ...mutation(), contextKey: proposal.contextKey, semanticKey: proposal.semanticKey, expectedReviewHash: proposal.expectedReviewHash };
    const result = await adoptPlanProposal(f.people.buyer, f.search.id, input);
    expect(result).toMatchObject({ ok: true, successorStepId: expect.any(String) });
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    await f.db.update(homes).set({ addressLine: "New inactive address" }).where(eq(homes.id, f.home.id));
    expect(await adoptPlanProposal(f.people.buyer, f.search.id, { ...input, expectedReviewHash: "stale" })).toEqual(result);
    expect(await adoptPlanProposal(f.people.partner, f.search.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await adoptPlanProposal(f.people.buyer, f.search.id, { ...input, semanticKey: "a-different-rule" })).toEqual({ ok: false, code: "validation" });
    expect(await adoptPlanProposal(f.people.buyer, f.search.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it.each(["earlierAt", "createdAt", "id"] as const)("offers only the newest Earlier comparison after repeated cycles using %s ordering", async ordering => {
    const f = await archivedProposal();
    const adopted = await adoptPlanProposal(f.people.buyer, f.search.id, { ...mutation(), contextKey: f.proposal.contextKey, semanticKey: f.proposal.semanticKey, expectedReviewHash: f.proposal.expectedReviewHash });
    expect(adopted.ok).toBe(true);
    if (!adopted.ok || !adopted.successorStepId) throw new Error("First adoption failed");
    const previous = f.pack(), applicable = previous.rules.find(rule => rule.version === 3)!;
    const inapplicable = { ...applicable, version: 4, appliesWhen: { eq: ["home.state", "NY"] } } satisfies typeof previous.rules[number];
    f.setPack({ ...previous, release: 4, rules: [...previous.rules, inapplicable] });
    let view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === adopted.successorStepId)!;
    expect(change.choices).toEqual(["keep", "earlier"]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, adopted.successorStepId, { ...mutation(), choice: "earlier", expectedReviewHash: change.expectedReviewHash })).toMatchObject({ ok: true });
    f.setPack({ ...previous, release: 5, rules: [...previous.rules, inapplicable, { ...applicable, version: 5, statement: "Third applicable proposal" }] });
    let expectedStepId = adopted.successorStepId;
    if (ordering !== "earlierAt") {
      const tiedAt = new Date("2026-11-20T12:00:00Z");
      await f.db.update(planStepOrigins).set({ earlierAt: tiedAt }).where(eq(planStepOrigins.stepId, f.step.id));
      await f.db.update(planStepOrigins).set({ earlierAt: tiedAt }).where(eq(planStepOrigins.stepId, adopted.successorStepId));
      await f.db.update(steps).set({ createdAt: tiedAt }).where(eq(steps.id, adopted.successorStepId));
      await f.db.update(steps).set({ createdAt: ordering === "createdAt" ? new Date(tiedAt.getTime() + 1000) : tiedAt }).where(eq(steps.id, f.step.id));
      expectedStepId = ordering === "createdAt" ? f.step.id : [f.step.id, adopted.successorStepId].sort().at(-1)!;
    }
    view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const comparisons = view.proposals.filter(row => row.contextKey === f.proposal.contextKey && row.semanticKey === f.proposal.semanticKey);
    expect(comparisons).toHaveLength(1);
    expect(comparisons[0].stepId).toBe(expectedStepId);
    const selected = comparisons[0], oldIds = [f.step.id, adopted.successorStepId];
    const oldSteps = (await f.db.select().from(steps)).filter(row => oldIds.includes(row.id));
    const oldOrigins = (await f.db.select().from(planStepOrigins)).filter(row => oldIds.includes(row.stepId));
    const input = { ...mutation(), contextKey: selected.contextKey, semanticKey: selected.semanticKey, expectedReviewHash: selected.expectedReviewHash };
    const result = await adoptPlanProposal(f.people.buyer, f.search.id, input);
    expect(result).toMatchObject({ ok: true, stepId: selected.stepId, successorStepId: expect.any(String), choice: "replace" });
    if (!result.ok || !result.successorStepId) throw new Error("Second displayed comparison was not adopted");
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId)))[0]).toMatchObject({ title: "Third applicable proposal", status: "todo", sourceRuleVersion: "5" });
    expect((await f.db.select().from(steps)).filter(row => oldIds.includes(row.id))).toEqual(oldSteps);
    expect((await f.db.select().from(planStepOrigins)).filter(row => oldIds.includes(row.stepId))).toEqual(oldOrigins);
    const events = await f.db.select().from(planEvents);
    expect(await adoptPlanProposal(f.people.buyer, f.search.id, input)).toEqual(result);
    expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("keeps inapplicable work active for follow-up and adopts every proposed editable field explicitly", async () => {
    const f = await changesFixture(), original = f.pack();
    const inapplicable = { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] } } satisfies typeof original.rules[number];
    f.setPack({ ...original, release: 2, rules: [...original.rules, inapplicable] });
    let view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const row = view.changes.find(row => row.stepId === f.step.id)!;
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: row.expectedReviewHash, choice: "keep" })).toMatchObject({ ok: true });
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toMatchObject({ earlierAt: null, dismissedAt: null, supersededAt: null });
    await updateStep(f.people.buyer, f.search.id, f.step.id, { title: "Household title", reason: "Household reason", domain: "title", ownerRole: "partner", assignedUserId: f.people.partner });
    f.setPack({ ...original, release: 3, rules: [...original.rules, inapplicable, { ...original.rules[0], version: 3, statement: "Proposed title", reason: "Proposed reason" }] });
    view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const changed = view.changes.find(row => row.stepId === f.step.id)!;
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: changed.expectedReviewHash, choice: "replace", adoptFields: ["title", "reason", "domain", "ownerRole", "assignedUserId"] });
    if (!result.ok) throw new Error(result.code);
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!)))[0]).toMatchObject({ title: "Proposed title", reason: "Proposed reason", domain: "general", ownerRole: "agent", assignedUserId: null });
  });

  it.each(["remove", "adopt"] as const)("denies %s receipt replay and a fresh nonce behind a fence even with deletion disabled", async command => {
    const { f, invoke } = await (async () => {
      if (command === "remove") {
        const f = await changed(), view = await readStepCompletion(f.people.buyer, f.search.id, f.step.id);
        if (!view.ok) throw new Error(view.code);
        const input = { ...mutation(), expectedVersion: view.view.version };
        return { f, invoke: (mutationId = input.mutationId) => removePlanStep(f.people.buyer, f.search.id, f.step.id, { ...input, mutationId }) };
      }
      const f = await archivedProposal(), input = { ...mutation(), contextKey: f.proposal.contextKey, semanticKey: f.proposal.semanticKey, expectedReviewHash: f.proposal.expectedReviewHash };
      return { f, invoke: (mutationId = input.mutationId) => adoptPlanProposal(f.people.buyer, f.search.id, { ...input, mutationId }) };
    })();
    expect(await invoke()).toMatchObject({ ok: true });
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    vi.stubEnv("TRUST_DELETION_ENABLED", "false"); vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(await invoke()).toEqual({ ok: false, code: "not_found" });
    expect(await invoke(crypto.randomUUID())).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("binds Keep existing date receipts to their choice and replays without writes after archival", async () => {
    const f = await changesFixture(), pack = f.pack();
    await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) });
    const anchor = (on: string) => saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on, at: null, zone: null } } });
    expect(await anchor("2026-11-02")).toMatchObject({ ok: true });
    const prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: prepared.expectedVersion, expectedProposalHash: prepared.expectedProposalHash! })).toMatchObject({ ok: true });
    expect(await anchor("2026-11-03")).toMatchObject({ ok: true });
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const row = view.changes.find(row => row.stepId === f.step.id)!;
    const input = { ...mutation(), choice: "keep_date", expectedReviewHash: row.expectedReviewHash };
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input);
    expect(result).toMatchObject({ ok: true, choice: "keep_date", successorStepId: null });
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, expectedReviewHash: "stale" })).toEqual(result);
    expect(await reviewPlanChange(f.people.partner, f.search.id, f.step.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, choice: "keep" })).toEqual({ ok: false, code: "validation" });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "step_read_only" });
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it.each(["buyer", "partner"] as const)("lets the %s keep proposed work in Earlier without editing the archived Step and reoffers changed evidence", async role => {
    const f = await archivedProposal(), selected = f.proposal;
    expect(planCopy.keepEarlier).toBe("Keep in Earlier work");
    expect(selected.choices).toEqual(["adopt", "keep_earlier"]);
    expect(reviewApi.keepPlanProposal).toBeTypeOf("function");
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins);
    const input = { ...mutation(), contextKey: selected.contextKey, semanticKey: selected.semanticKey, expectedReviewHash: selected.expectedReviewHash };
    const result = await reviewApi.keepPlanProposal(f.people[role], f.search.id, input);
    expect(result).toEqual({ ok: true, stepId: selected.stepId, successorStepId: null, choice: "keep_earlier" });
    expect(await f.db.select().from(steps)).toEqual(rows);
    const after = await f.db.select().from(planStepOrigins), keptHash = after.find(row => row.stepId === selected.stepId)!.reviewedProposalHash;
    expect(keptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(after).toEqual(origins.map(row => row.stepId === selected.stepId ? { ...row, reviewedProposalHash: keptHash } : row));
    let view = await readPlanChanges(f.people.buyer, f.search.id);
    expect(view.ok && view.proposals.some(row => row.contextKey === selected.contextKey && row.semanticKey === selected.semanticKey)).toBe(false);
    const pack = f.pack(); f.setPack({ ...pack, release: 4, rules: [...pack.rules, { ...pack.rules.find(rule => rule.version === 3)!, version: 4, statement: "New evidence for Earlier work" }] });
    view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const changed = view.proposals.find(row => row.contextKey === selected.contextKey && row.semanticKey === selected.semanticKey)!;
    expect(changed).toMatchObject({ choices: ["adopt", "keep_earlier"] });
    expect(changed.expectedReviewHash).not.toBe(input.expectedReviewHash);
    expect(await reviewApi.keepPlanProposal(f.people[role], f.search.id, { ...input, ...mutation() })).toEqual({ ok: false, code: "stale_review" });
    expect(await f.db.select().from(steps)).toEqual(rows);
  });

  it("replays Keep in Earlier without writes and binds its receipt to the actor, command and scope", async () => {
    const f = await archivedProposal(), selected = f.proposal;
    expect(reviewApi.keepPlanProposal).toBeTypeOf("function");
    const input = { ...mutation(), contextKey: selected.contextKey, semanticKey: selected.semanticKey, expectedReviewHash: selected.expectedReviewHash };
    const result = await reviewApi.keepPlanProposal(f.people.buyer, f.search.id, input);
    expect(result.ok).toBe(true);
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(events.find(row => row.mutationId === input.mutationId)).toMatchObject({ actorUserId: f.people.buyer, stepId: selected.stepId, payload: { command: "keep_proposal", choice: "keep_earlier", reviewResult: result } });
    expect(await reviewApi.keepPlanProposal(f.people.buyer, f.search.id, { ...input, expectedReviewHash: "stale" })).toEqual(result);
    expect(await reviewApi.keepPlanProposal(f.people.partner, f.search.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await adoptPlanProposal(f.people.buyer, f.search.id, input)).toEqual({ ok: false, code: "validation" });
    expect(await reviewApi.keepPlanProposal(f.people.buyer, f.search.id, { ...input, semanticKey: "different_scope" })).toEqual({ ok: false, code: "validation" });
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it.each(["fenced", "revoked", "role_changed"] as const)("checks current %s access before Keep in Earlier receipt replay", async mode => {
    const f = await archivedProposal(), selected = f.proposal;
    expect(reviewApi.keepPlanProposal).toBeTypeOf("function");
    const input = { ...mutation(), contextKey: selected.contextKey, semanticKey: selected.semanticKey, expectedReviewHash: selected.expectedReviewHash };
    expect(await reviewApi.keepPlanProposal(f.people.partner, f.search.id, input)).toMatchObject({ ok: true });
    if (mode === "fenced") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    else await f.db.update(memberships).set(mode === "revoked" ? { removedAt: new Date() } : { role: "realtor" }).where(and(eq(memberships.searchId, f.search.id), eq(memberships.userId, f.people.partner)));
    vi.stubEnv("TRUST_DELETION_ENABLED", "false"); vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    const expected = { ok: false, code: mode === "role_changed" ? "forbidden" : "not_found" };
    expect(await reviewApi.keepPlanProposal(f.people.partner, f.search.id, input)).toEqual(expected);
    expect(await reviewApi.keepPlanProposal(f.people.partner, f.search.id, { ...input, ...mutation() })).toEqual(expected);
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("keeps only the newest Earlier origin suppressed without falling back to an older comparison", async () => {
    const f = await repeatedEarlierProposal();
    expect(reviewApi.keepPlanProposal).toBeTypeOf("function");
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const selected = view.proposals.find(row => row.stepId === f.newestEarlierStepId)!;
    expect(selected).toBeDefined();
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins);
    expect(await reviewApi.keepPlanProposal(f.people.buyer, f.search.id, { ...mutation(), contextKey: selected.contextKey, semanticKey: selected.semanticKey, expectedReviewHash: selected.expectedReviewHash })).toMatchObject({ ok: true });
    const next = await readPlanChanges(f.people.buyer, f.search.id);
    expect(next.ok && next.proposals.some(row => row.contextKey === selected.contextKey && row.semanticKey === selected.semanticKey)).toBe(false);
    const after = await f.db.select().from(planStepOrigins);
    expect(after.find(row => row.stepId === f.step.id)).toEqual(origins.find(row => row.stepId === f.step.id));
    expect(after.find(row => row.stepId === f.newestEarlierStepId)!.reviewedProposalHash).not.toBe(origins.find(row => row.stepId === f.newestEarlierStepId)!.reviewedProposalHash);
    expect(await f.db.select().from(steps)).toEqual(rows);
  });
});
