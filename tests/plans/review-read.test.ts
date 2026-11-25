import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { documents, homes, memberships, planEvents, plans, planStepOrigins, searches, statePackReleases, steps } from "@/lib/db/schema";
import * as review from "@/lib/plans/review";
import { readPlanChanges, reviewPlanChange } from "@/lib/plans/review";
import { withRenderContext } from "@/lib/deals/context";
import { createStep, transitionStep, updateStep } from "@/lib/steps/commands";
import { createDocument } from "@/lib/documents/commands";
import { generatePlan, generationEvidence, readPlanPreview } from "@/lib/plans/generation";
import { confirmStepDate, readStepDateProposal } from "@/lib/plans/dates";
import { saveIntake } from "@/lib/plans/intake";
import { hash, proposePlan } from "@/lib/plans/proposals";
import { addressKey } from "@/lib/jurisdictions/model";
import { resolveHome } from "@/lib/jurisdictions/resolve-home";
import { geographyFixture } from "../jurisdictions/fixtures";
import { createRuleEngine, notice } from "@/lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema, topics } from "@/lib/state-rules/model";
import { toRulesFacts } from "@/lib/state-rules/intake-adapter";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation } from "./changes-fixtures";

async function changed() {
  const f = await changesFixture(), pack = f.pack();
  f.setPack({ ...pack, rules: [...pack.rules, { ...pack.rules[0], version: 2, statement: "Proposed evidence" }] });
  return f;
}
async function read(f: Pick<Awaited<ReturnType<typeof changesFixture>>, "people" | "search">) {
  const view = await readPlanChanges(f.people.buyer, f.search.id);
  if (!view.ok) throw new Error(view.code);
  return view;
}
async function anchor(f: Awaited<ReturnType<typeof changesFixture>>, on: string) {
  const pack = f.pack();
  await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
  expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on, at: null, zone: null } } })).toMatchObject({ ok: true });
}
async function countyFixture(eventSelection = false) {
  const f = await changesFixture(), original = f.pack();
  const countyRule = { ...original.rules[0], ruleId: "PA.plan.county", scope: { state: "PA", countyFips: "42101" },
    ...(eventSelection ? { effectiveAt: { eventKey: "events.contractEffective" } } : {}),
  } satisfies typeof original.rules[number];
  f.setPack({ ...original, release: 2, rules: [...original.rules, countyRule] });
  await anchor(f, "2026-11-02");
  expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
  const [countyStep] = await f.db.select().from(steps).where(eq(steps.sourceRuleKey, countyRule.ruleId));
  expect(countyStep).toBeDefined();
  return { ...f, countyRule, countyStep };
}
async function reusableSuccessorFixture(unresolvedCounty = false) {
  const f = await changesFixture(), original = f.pack();
  let home = f.home;
  if (unresolvedCounty) [home] = await f.db.update(homes).set({ countyFips: null, countyName: null }).where(eq(homes.id, home.id)).returning();
  const successor = { ...original.rules[0], ruleId: "PA.plan.successor", statement: "Successor work", replacesRuleIds: [original.rules[0].ruleId] };
  f.setPack({ ...original, release: 2, rules: [...original.rules, successor] });
  await anchor(f, "2026-11-02");
  const [plan] = await f.db.select().from(plans).where(eq(plans.id, f.plan.id)), pack = f.pack();
  const candidate = proposePlan({ facts: plan.facts, home, packs: [pack], checks: pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" })), privateUse: true, now: new Date() }).candidates.find(candidate => candidate.semanticKey === successor.ruleId)!;
  const g = candidate.generatedFields;
  const created = await createStep(f.people.buyer, f.search.id, { title: g.title, reason: g.reason, ownerRole: g.ownerRole, domain: g.domain, sourceKind: g.source.kind, sourceUrl: g.source.url, sourceQuote: g.source.quote, sourceLocator: g.source.locator, sourceRuleKey: g.source.ruleId, sourceRuleVersion: g.source.ruleVersion });
  if (!created.ok) throw new Error(created.code);
  await f.db.insert(planStepOrigins).values({ stepId: created.stepId, planId: f.plan.id, contextKey: candidate.contextKey, semanticKey: candidate.semanticKey, originKind: candidate.originKind, originVersion: candidate.originVersion, phase: candidate.phase, inputHash: candidate.inputHash, generatedFields: candidate.generatedFields, dateProposal: candidate.dateProposal });
  return { ...f, home, successor, successorStepId: created.stepId };
}
async function commitCensusCounty(f: Awaited<ReturnType<typeof reusableSuccessorFixture>>, countyFips = "42101") {
  const [before] = await f.db.select().from(homes).where(eq(homes.id, f.home.id));
  // Initialize a retryable lookup; geography itself is committed only by the
  // public resolver below, with the address and Plan context unchanged.
  await f.db.update(homes).set({ jurisdictionLookup: { ...before.jurisdictionLookup!, status: "unavailable", retryAfter: null } }).where(eq(homes.id, before.id));
  const body = geographyFixture("pa");
  body.result.addressMatches[0].geographies.Counties = [{ GEOID: countyFips, NAME: countyFips === "42101" ? "Philadelphia County" : "Adams County" }];
  const fetchImpl = vi.fn(async () => Response.json(body));
  // Keep the fixture's evidence recording time fixed so this isolates county /
  // zone arithmetic from an unrelated home.state recording-time hash change.
  const recordedAt = Date.parse(before.jurisdictionLookup!.resolvedAt!);
  expect(await resolveHome(f.people.buyer, f.search.id, f.home.id, { fetchImpl, now: () => recordedAt })).toMatchObject({ status: expect.stringMatching(/^(resolved|partial)$/) });
  expect(fetchImpl).toHaveBeenCalledOnce();
  const [after] = await f.db.select().from(homes).where(eq(homes.id, f.home.id));
  expect(addressKey(after)).toBe(addressKey(before));
  expect(after.countyFips).toBe(countyFips);
  const [plan] = await f.db.select().from(plans).where(eq(plans.id, f.plan.id)), pack = f.pack();
  const current = proposePlan({ facts: plan.facts, home: after, packs: [pack], checks: pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" })), privateUse: true, now: new Date() }).candidates.find(candidate => candidate.semanticKey === f.successor.ruleId)!;
  const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.successorStepId));
  expect(current.reviewHash).toBe(origin.generatedFields.reviewHash);
  return after;
}

describe("docs/specs/plan.md — household-only read-only review snapshots", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("retains source warnings and every unresolved gap after Keep", async () => {
    const f = await changed();
    const before = await read(f), row = before.changes.find(row => row.stepId === f.step.id)!;
    const generatedGaps = (await f.db.select().from(planStepOrigins)).filter(row => row.originKind === "gap");
    expect(before.warnings).toContain(notice);
    for (const gap of generatedGaps) expect(before.gaps.map(row => row.text)).toContain(gap.generatedFields.fullText);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedReviewHash: row.expectedReviewHash, choice: "keep" })).toMatchObject({ ok: true });
    const after = await read(f);
    expect(after.warnings).toEqual(before.warnings);
    expect(after.gaps).toEqual(before.gaps);
    expect(after.changes.some(row => row.stepId === f.step.id)).toBe(false);
  });

  it("denies professionals Review while preserving their allowlisted preview without Step IDs or raw maps", async () => {
    const f = await changed();
    expect(await readPlanChanges(f.people.agent, f.search.id)).toEqual({ ok: false, code: "forbidden" });
    expect(await readPlanChanges(f.people.family, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanChanges(f.people.other, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanChanges(null, f.search.id)).toEqual({ ok: false, code: "unauthenticated" });
    const preview = await readPlanPreview(f.people.agent, f.search.id);
    expect(preview.ok).toBe(true);
    const serialized = JSON.stringify(preview);
    for (const privateKey of ["facts", "inputHash", "reviewHash", "expectedReviewHash", "stepId", "generatedFields"]) expect(serialized).not.toContain(`"${privateKey}"`);
    expect(serialized).not.toContain(f.step.id);
  });

  it("does not provision or repair a legacy household without a Plan", async () => {
    const f = await commandFixture();
    expect(await read(f)).toEqual({ ok: true, changes: [], proposals: [], gaps: [], warnings: [] });
    expect(await f.db.select().from(plans)).toEqual([]);
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });

  it("projects allowlisted old/proposed fields and guards an unavailable document clause", async () => {
    const f = await changed();
    await f.db.update(steps).set({ sourceKind: "document", sourceDocumentId: null, sourceQuote: "PRIVATE CLAUSE", sourceLocator: "PRIVATE LOCATOR", sourceUrl: null, sourceRuleKey: null, sourceRuleVersion: null }).where(eq(steps.id, f.step.id));
    const view = await read(f), row = view.changes.find(row => row.stepId === f.step.id)!;
    expect(row.old.source).toMatchObject({ available: false, quote: null, locator: null, notice: expect.any(String) });
    const serialized = JSON.stringify(view);
    for (const forbidden of ["PRIVATE CLAUSE", "PRIVATE LOCATOR", "generatedFields", "inputHash", "countingConvention", "recordedByUserId", "buyer@example.com"]) expect(serialized).not.toContain(forbidden);
    expect(Object.keys(row.old).sort()).toEqual(["assignedUserId", "date", "domain", "ownerRole", "reason", "source", "title"]);
    expect(Object.keys(row.proposed!).sort()).toEqual(Object.keys(row.old).sort());
  });

  it("performs no writes or repair and rejects revoked and fenced reads", async () => {
    const f = await changed();
    const snapshot = async () => ({ steps: await f.db.select().from(steps), origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents), members: await f.db.select().from(memberships), plans: await f.db.select().from(plans) });
    const before = await snapshot();
    await read(f); await read(f);
    expect(await snapshot()).toEqual(before);
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    expect(await readPlanChanges(f.people.partner, f.search.id)).toEqual({ ok: false, code: "not_found" });
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    expect(await readPlanChanges(f.people.buyer, f.search.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("excludes inactive address work without archiving or changing the old Step", async () => {
    const f = await changed(), before = await f.db.select().from(planStepOrigins);
    await f.db.update(homes).set({ addressLine: "2 Different St" }).where(eq(homes.id, f.home.id));
    const view = await read(f);
    expect(view.changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(view.proposals.some(row => row.stepId === f.step.id)).toBe(false);
    expect(await f.db.select().from(planStepOrigins)).toEqual(before);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(f.step);
  });

  it("opens date-only review after confirmation while an unconfirmed anchor remains proposal-only", async () => {
    const f = await changesFixture();
    await anchor(f, "2026-11-02");
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    const prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: prepared.expectedVersion, expectedProposalHash: prepared.expectedProposalHash! })).toMatchObject({ ok: true });
    await anchor(f, "2026-11-03");
    const row = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(row).toMatchObject({ causes: ["date_changed"], choices: ["confirm_date", "keep_date"], old: { date: { kind: "confirmed", on: "2026-11-07", derivation: { inputs: { "events.contractEffective": { value: { on: "2026-11-02" } } }, period: { count: "calendar", offset: { days: 5, direction: "after" }, calendarId: null, calendarVersion: null, includeAnchor: false, roll: "none", cutoff: null }, propertyZone: "America/New_York" } } }, proposed: { date: { kind: "proposed", on: "2026-11-08", derivation: { inputs: { "events.contractEffective": { value: { on: "2026-11-03" } } }, period: { count: "calendar", offset: { days: 5 } }, propertyZone: "America/New_York" } } } });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBe("2026-11-07");
  });

  it("allows same-pin reconfirmation with household edits but independently rejects kept material or ambiguous proposals", async () => {
    const f = await changesFixture(); await anchor(f, "2026-11-02");
    const api = review as Record<string, unknown>;
    expect(api.dateReconfirmationAllowed).toBeTypeOf("function");
    const allowed = async () => withRenderContext(f.people.buyer, f.search.id, null, async (tx, ctx) => review.dateReconfirmationAllowed(tx, ctx, (await tx.select().from(steps).where(eq(steps.id, f.step.id)))[0]));
    await updateStep(f.people.buyer, f.search.id, f.step.id, { title: "Household wording", ownerRole: "partner", assignedUserId: f.people.partner });
    expect(await allowed()).toBe(true);
    const original = f.pack();
    f.setPack({ ...original, rules: [...original.rules, { ...original.rules[0], version: 2, statement: "New content" }] });
    const row = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(row.choices).toEqual(["keep", "replace"]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: row.expectedReviewHash })).toMatchObject({ ok: true });
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(await allowed()).toBe(false);
    f.setPack({ ...original, rules: [...original.rules, { ...original.rules[0], ruleId: "PA.plan.successor", replacesRuleIds: ["PA.plan.review"] }] });
    expect(await allowed()).toBe(false);
    f.setPack({ ...original, rules: [...original.rules, ...["PA.plan.successorOne", "PA.plan.successorTwo"].map(ruleId => ({ ...original.rules[0], ruleId, replacesRuleIds: ["PA.plan.review"] }))] });
    expect(await allowed()).toBe(false);
    f.setPack(original);
    await f.db.update(steps).set({ sourceRuleVersion: "99" }).where(eq(steps.id, f.step.id));
    expect(await allowed()).toBe(false);
    await f.db.update(steps).set({ sourceRuleVersion: f.step.sourceRuleVersion }).where(eq(steps.id, f.step.id));
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await allowed()).toBe(false);
  });

  it("keeps a date-only comparison without replacing work and prompts again for the next changed anchor", async () => {
    const f = await changesFixture(); await anchor(f, "2026-11-02");
    const prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: prepared.expectedVersion, expectedProposalHash: prepared.expectedProposalHash! })).toMatchObject({ ok: true });
    await anchor(f, "2026-11-03");
    const row = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    const before = await f.db.select().from(steps);
    for (const choice of ["replace", "keep", "confirm_date"]) expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice, expectedReviewHash: row.expectedReviewHash })).toEqual({ ok: false, code: "validation" });
    const input = { ...mutation(), choice: "keep_date", expectedReviewHash: row.expectedReviewHash };
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input)).toMatchObject({ ok: true, choice: "keep_date", successorStepId: null });
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(await f.db.select().from(steps)).toEqual(before);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.step.id)))[0]).toMatchObject({ supersededAt: null, earlierAt: null, dismissedAt: null });
    await anchor(f, "2026-11-04");
    expect((await read(f)).changes.find(row => row.stepId === f.step.id)).toMatchObject({ choices: ["confirm_date", "keep_date"], proposed: { date: { on: "2026-11-09" } } });
    const pack = f.pack(); f.setPack({ ...pack, rules: [...pack.rules, { ...pack.rules[0], version: 2, statement: "Changed rule content" }] });
    const material = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(material.choices).toEqual(["keep", "replace"]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep_date", expectedReviewHash: material.expectedReviewHash })).toEqual({ ok: false, code: "validation" });
  });

  it("limits date derivations to arithmetic inputs with provenance and keeps source pins alongside each date", async () => {
    const f = await changesFixture(); await anchor(f, "2026-11-02");
    const prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.step.id, { ...mutation(), expectedVersion: prepared.expectedVersion, expectedProposalHash: prepared.expectedProposalHash! })).toMatchObject({ ok: true });
    const [accepted] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const convention = { ...prepared.proposal!.convention, inputs: { ...prepared.proposal!.convention.inputs, "household.private": { value: "PRIVATE ANSWER", provenance: "household_confirmed", asOf: "2026-11-01T00:00:00Z" } } };
    await f.db.update(steps).set({ countingConvention: convention }).where(eq(steps.id, f.step.id));
    const event = (await f.db.select().from(planEvents)).find(event => event.stepId === f.step.id && event.event === "step.date_confirmed")!;
    await f.db.update(planEvents).set({ payload: { ...event.payload, newDerivation: { ...event.payload.newDerivation, countingConvention: convention } } }).where(eq(planEvents.id, event.id));
    await anchor(f, "2026-11-03");
    const row = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(row.old.date.derivation?.inputs).toEqual({ "events.contractEffective": prepared.proposal!.convention.inputs["events.contractEffective"] });
    expect(row.old.date.derivation?.inputs["events.contractEffective"]).toMatchObject({ provenance: "household_confirmed", asOf: expect.any(String) });
    expect(row.old.source).toMatchObject({ ruleId: accepted.sourceRuleKey, ruleVersion: accepted.sourceRuleVersion, url: accepted.sourceUrl, quote: accepted.sourceQuote, locator: accepted.sourceLocator });
    expect(row.proposed?.source).toEqual(row.old.source);
    expect(JSON.stringify(row)).not.toContain("PRIVATE ANSWER");
    expect(JSON.stringify(row)).not.toContain("household.private");
    expect(JSON.stringify(row)).not.toContain("recordedByUserId");
  });

  it.each(["unchecked", "stale", "readiness", "unknown_condition", "missing_pack", "missing_rule", "missing_selection"] as const)("keeps existing work active when %s evidence cannot prove it inapplicable", async mode => {
    const f = await changesFixture(), original = f.pack();
    if (mode === "unchecked") vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [original], checks: [] });
    if (mode === "stale") f.setPack({ ...original, rules: original.rules.map(rule => ({ ...rule, status: "needs-re-check" })) });
    if (mode === "readiness") vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    if (mode === "unknown_condition") f.setPack({ ...original, release: 2, rules: [...original.rules, { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.hoa", true] } }] });
    if (mode === "missing_pack") vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [], checks: [] });
    if (mode === "missing_rule") f.setPack({ ...original, rules: [] });
    if (mode === "missing_selection") f.setPack({ ...original, release: 2, rules: [{ ...original.rules[0], version: 2, effectiveFrom: "2027-01-01" }] });
    const before = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    const view = await read(f);
    expect(view.changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(view.proposals.some(row => row.stepId === f.step.id)).toBe(false);
    expect(view.gaps.length + view.warnings.length).toBeGreaterThan(0);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "earlier", expectedReviewHash: "a".repeat(64) })).toEqual({ ok: false, code: "stale_review" });
    expect(await f.db.select().from(steps)).toEqual(before); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it.each(["unchecked", "stale", "readiness"] as const)("does not rely on an affirmative false condition from %s guidance", async mode => {
    const f = await changesFixture(), pack = f.pack();
    f.setPack({ ...pack, release: 2, rules: [...pack.rules, { ...pack.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] }, ...(mode === "stale" ? { status: "needs-re-check" as const } : {}) }] });
    if (mode === "unchecked") vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [f.pack()], checks: [] });
    if (mode === "readiness") vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    const view = await read(f);
    expect(view.changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(view.warnings.length + view.gaps.length).toBeGreaterThan(0);
  });

  it("offers affirmative false rule work Earlier but keeps an absent gap active, and cash proves preapproval inapplicable", async () => {
    const f = await changesFixture(), original = f.pack();
    f.setPack({ ...original, release: 2, rules: [...original.rules, { ...original.rules[0], version: 2, appliesWhen: { eq: ["home.state", "NY"] } }] });
    expect((await read(f)).changes.find(row => row.stepId === f.step.id)).toMatchObject({ causes: ["inapplicable"], choices: ["keep", "earlier"], proposed: null });
    const gap = (await f.db.select().from(planStepOrigins)).find(row => row.originKind === "gap" && row.generatedFields.fullText.includes("financing type"))!;
    expect(gap).toBeDefined();
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), answers: { "household.financing": "conventional" } })).toMatchObject({ ok: true });
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    const preapproval = (await f.db.select().from(planStepOrigins)).find(row => row.originKind === "national" && row.semanticKey === "preapproval")!;
    expect(preapproval).toBeDefined();
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), answers: { "household.financing": "cash" } })).toMatchObject({ ok: true });
    const view = await read(f);
    expect(view.changes.find(row => row.stepId === preapproval.stepId)).toMatchObject({ causes: ["inapplicable"], choices: ["keep", "earlier"] });
    expect(view.changes.some(row => row.stepId === gap.stepId)).toBe(false);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, gap.stepId)))[0]).toMatchObject({ earlierAt: null, dismissedAt: null, supersededAt: null });
  });

  it.each(["checked", "unchecked", "unknown_anchor", "missing_pin"] as const)("requires the checked exact origin pin and effective date when all accumulated scopes are false: %s", async mode => {
    const f = await countyFixture(mode === "unknown_anchor");
    if (mode === "unknown_anchor") expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": null } })).toMatchObject({ ok: true });
    await f.db.update(homes).set({ countyFips: "42001", countyName: "Adams" }).where(eq(homes.id, f.home.id));
    if (mode === "missing_pin") f.setPack({ ...f.pack(), release: 3, rules: [...f.pack().rules.filter(rule => rule.ruleId !== f.countyRule.ruleId), { ...f.countyRule, version: 2 }] });
    if (mode === "unchecked") vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [f.pack()], checks: [] });
    const view = await read(f), row = view.changes.find(row => row.stepId === f.countyStep.id);
    if (mode === "checked") expect(row).toMatchObject({ causes: ["inapplicable"], choices: ["keep", "earlier"] });
    else expect(row).toBeUndefined();
  });

  it("does not archive a private AI pin merely because unrelated public guidance is ready outside all its scopes", async () => {
    const f = await countyFixture(), pack = structuredClone(f.pack()), citations = pack.rules[0].citations;
    const verifiedAt = "2026-11-12T12:00:00Z";
    pack.rules.push({ ...pack.rules[0], version: 2, status: "Confirmed", lastVerifiedAt: verifiedAt, reviewer: { userId: "fixture-reviewer", displayName: "Fixture reviewer", confirmedAt: verifiedAt, basis: "Synthetic checked evidence" } });
    pack.release = 3;
    pack.coverage.topics = topics.map(topic => ({ topic, scope: { state: "PA" }, status: topic === "periods" ? "covered" : "not_applicable", ruleIds: topic === "periods" ? [pack.rules[0].ruleId] : [], citations, reason: "Synthetic readiness control", askRole: "agent" }));
    pack.coverage.taxes = [{ state: "PA" as const }, { state: "PA" as const, countyFips: "42001" }].flatMap(scope => (["transfer", "recordation", "excise"] as const).map(taxKind => ({ scope, taxKind, componentIds: [], zero: true, citations, reason: "Synthetic zero coverage control" })));
    pack.readiness = pack.readiness.map(entry => ({ ...entry, status: "ready", source: "https://example.com/readiness", reviewer: "Fixture reviewer", reviewedAt: verifiedAt }));
    const ready = statePackSchema.parse(pack); f.setPack(ready);
    const [home] = await f.db.update(homes).set({ countyFips: "42001", countyName: "Adams", jurisdictionLookup: { ...f.home.jurisdictionLookup!, placeStatus: "not_in_place" } }).where(eq(homes.id, f.home.id)).returning();
    const [plan] = await f.db.select().from(plans).where(eq(plans.id, f.plan.id));
    const checks = ready.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
    expect(createRuleEngine(ready, checks).evaluateRules(toRulesFacts(plan.facts, home, ready), new Date().toISOString().slice(0, 10)).readiness).toMatchObject({ ready: true });
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "false");
    expect((await read(f)).changes.some(row => row.stepId === f.countyStep.id)).toBe(false);
  });

  it("offers unchanged proposed work for explicit replacement after a real Core source edit", async () => {
    const f = await changesFixture();
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { sourceUrl: "https://example.com/changed-source" })).toMatchObject({ ok: true });
    const row = (await read(f)).changes.find(row => row.stepId === f.step.id);
    expect(row).toMatchObject({ causes: ["source_changed"], choices: ["keep", "replace"], old: { source: { url: "https://example.com/changed-source" } }, proposed: { source: { url: f.step.sourceUrl } } });
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.step.id));
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: row!.expectedReviewHash });
    expect(result).toMatchObject({ ok: true, successorStepId: expect.any(String) });
    if (!result.ok) throw new Error(result.code);
    expect((await f.db.select().from(steps).where(eq(steps.id, result.successorStepId!)))[0]).toMatchObject({ status: "todo", sourceKind: f.step.sourceKind, sourceUrl: f.step.sourceUrl, sourceQuote: f.step.sourceQuote, sourceLocator: f.step.sourceLocator, sourceRuleKey: f.step.sourceRuleKey, sourceRuleVersion: f.step.sourceRuleVersion });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0]).toEqual(before);
  });

  it("keeps one source-edit revision suppressed across household edits but prompts again for the next source edit", async () => {
    const f = await changesFixture();
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { sourceUrl: "https://example.com/first-source" })).toMatchObject({ ok: true });
    const first = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(first).toBeDefined();
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: first.expectedReviewHash })).toMatchObject({ ok: true });
    expect(await updateStep(f.people.partner, f.search.id, f.step.id, { title: "Our retained wording", reason: "Our follow-up", ownerRole: "partner", assignedUserId: f.people.partner })).toMatchObject({ ok: true });
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { sourceUrl: "https://example.com/second-source" })).toMatchObject({ ok: true });
    const next = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(next).toMatchObject({ causes: ["source_changed"], choices: ["keep", "replace"] });
    expect(next.expectedReviewHash).not.toBe(first.expectedReviewHash);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: first.expectedReviewHash })).toEqual({ ok: false, code: "stale_review" });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: next.expectedReviewHash })).toMatchObject({ ok: true });
  });

  it("guards drifted document clauses without using hidden quote or locator content in review freshness", async () => {
    const f = await changesFixture(), doc = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Private source" });
    if (!doc.ok) throw new Error(doc.code);
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { sourceKind: "document", sourceUrl: null, sourceRuleKey: null, sourceRuleVersion: null, sourceDocumentId: doc.documentId, sourceQuote: "PRIVATE CLAUSE A", sourceLocator: "PRIVATE LOCATOR A" })).toMatchObject({ ok: true });
    await f.db.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, doc.documentId));
    const first = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(first).toMatchObject({ causes: ["source_changed"], old: { source: { available: false, quote: null, locator: null } } });
    // No source-edit event or public version changed: protected contents must
    // not be mixed into either comparison or Step freshness metadata.
    await f.db.update(steps).set({ sourceQuote: "PRIVATE CLAUSE B", sourceLocator: "PRIVATE LOCATOR B" }).where(eq(steps.id, f.step.id));
    const next = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(next.expectedReviewHash).toBe(first.expectedReviewHash);
    expect(JSON.stringify(next)).not.toContain("PRIVATE CLAUSE"); expect(JSON.stringify(next)).not.toContain("PRIVATE LOCATOR");
  });

  it.each(["complete", "title", "reanchor"] as const)("keeps a predecessor suppressed after ordinary successor %s, but reopens for material evidence", async mode => {
    const f = await reusableSuccessorFixture(), initial = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(initial.existingSuccessor).toEqual({ stepId: f.successorStepId, requiresReview: false });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: initial.expectedReviewHash })).toMatchObject({ ok: true });
    if (mode === "complete") expect(await transitionStep(f.people.buyer, f.search.id, f.successorStepId, "complete", { ...mutation(), note: "Household confirmed the work" })).toMatchObject({ ok: true });
    if (mode === "title") expect(await updateStep(f.people.buyer, f.search.id, f.successorStepId, { title: "Our successor wording" })).toMatchObject({ ok: true });
    if (mode === "reanchor") {
      await anchor(f, "2026-11-03");
      expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
      expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.successorStepId)))[0].dateProposal?.on).toBe("2026-11-08");
    }
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    const pack = f.pack(); f.setPack({ ...pack, release: 3, rules: [...pack.rules, { ...f.successor, version: 2, statement: "New material successor evidence" }] });
    expect((await read(f)).changes.find(row => row.stepId === f.step.id)).toMatchObject({ existingSuccessor: { stepId: f.successorStepId, requiresReview: true } });
  });

  it("binds a prepared Replace to successor work freshness while keeping the material comparison stable", async () => {
    const f = await reusableSuccessorFixture(), initial = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(await updateStep(f.people.buyer, f.search.id, f.successorStepId, { title: "A later household edit" })).toMatchObject({ ok: true });
    const latest = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(latest.expectedReviewHash).not.toBe(initial.expectedReviewHash);
    const origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: initial.expectedReviewHash })).toEqual({ ok: false, code: "stale_review" });
    expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: latest.expectedReviewHash });
    expect(result).toMatchObject({ ok: true, successorStepId: f.successorStepId });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)))[0].title).toBe("A later household edit");
  });

  it("keeps an unconfirmed successor comparison suppressed after a public Census commit before Refresh", async () => {
    const f = await reusableSuccessorFixture(true), initial = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(initial.existingSuccessor).toEqual({ stepId: f.successorStepId, requiresReview: false });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: initial.expectedReviewHash })).toMatchObject({ ok: true });
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(origins.find(row => row.stepId === f.successorStepId)!.dateProposal?.on).toBeNull();
    await commitCensusCounty(f);
    expect(await readStepDateProposal(f.people.buyer, f.search.id, f.successorStepId)).toMatchObject({ ok: true, proposal: { on: "2026-11-07", convention: { propertyZone: "America/New_York" } } });
    expect((await read(f)).changes.some(row => row.stepId === f.step.id)).toBe(false);
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });

  it("reuses an unconfirmed successor on fresh Replace after a public Census commit without Refresh", async () => {
    const f = await reusableSuccessorFixture(true);
    const [before] = await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)), [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.successorStepId));
    await commitCensusCounty(f);
    const change = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: change.expectedReviewHash });
    expect(result).toMatchObject({ ok: true, successorStepId: f.successorStepId });
    expect(change.existingSuccessor).toEqual({ stepId: f.successorStepId, requiresReview: false });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)))[0]).toEqual(before);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, f.successorStepId)))[0]).toEqual(origin);
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === f.successor.ruleId)).toHaveLength(1);
  });

  it("requires review for a confirmed successor date changed by a public Census commit before Refresh", async () => {
    const f = await reusableSuccessorFixture(), prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.successorStepId);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(await confirmStepDate(f.people.buyer, f.search.id, f.successorStepId, { ...mutation(), expectedVersion: prepared.expectedVersion, expectedProposalHash: prepared.expectedProposalHash! })).toMatchObject({ ok: true });
    const initial = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(initial.existingSuccessor).toEqual({ stepId: f.successorStepId, requiresReview: false });
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "keep", expectedReviewHash: initial.expectedReviewHash })).toMatchObject({ ok: true });
    await commitCensusCounty(f, "42001");
    const change = (await read(f)).changes.find(row => row.stepId === f.step.id)!;
    expect(change).toMatchObject({ existingSuccessor: { stepId: f.successorStepId, requiresReview: true }, choices: ["keep"] });
    const rows = await f.db.select().from(steps), origins = await f.db.select().from(planStepOrigins), events = await f.db.select().from(planEvents);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { ...mutation(), choice: "replace", expectedReviewHash: change.expectedReviewHash })).toEqual({ ok: false, code: "stale_review" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.successorStepId)))[0].dueOn).toBe("2026-11-07");
    expect(await f.db.select().from(steps)).toEqual(rows); expect(await f.db.select().from(planStepOrigins)).toEqual(origins); expect(await f.db.select().from(planEvents)).toEqual(events);
  });
});
