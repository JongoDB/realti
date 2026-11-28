import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StepActionControls } from "@/app/s/[searchId]/plan/step-actions";
import { eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "@/lib/db/schema";
import { documents, homes, memberships, participants, plans, planEvents, planStepOrigins, searches, ruleSources, ruleSourceSnapshots, ruleVersionSources, stateRules, stateRuleVersions, statePackReleases, steps, user } from "@/lib/db/schema";
import { setTestDb, type AppDatabase } from "@/lib/db/client";
import { createStep, transitionStep, updateStep } from "@/lib/steps/commands";
import { createDeal, closeDeal, terminateDeal } from "@/lib/deals/commands";
import { attachDocument, createDocument, deleteDocument } from "@/lib/documents/commands";
import { createSearch } from "@/lib/searches/create-search";
import { updateHome } from "@/lib/homes/commands";
import { confirmStepDate, readStepDateProposal } from "@/lib/plans/dates";
import { generationEvidence } from "@/lib/plans/evidence";
import { ruleContentHash } from "@/lib/state-rules/model";
import { hash } from "@/lib/plans/proposals";
import { planCopy } from "@/lib/copy/plan";
import { usePlanHome } from "@/lib/plans/intake";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { changesFixture, mutation, reviewPack } from "./changes-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/s/[searchId]/plan/review-actions", () => ({ confirmStepDateAction: vi.fn(), readDateConfirmationAction: vi.fn(), removePlanStepAction: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof commandFixture>>;
async function api() {
  const path = "../../lib/plans/screen";
  const loaded = await import(path).catch(() => ({})) as Partial<typeof import("../../lib/plans/screen")>;
  expect(loaded.readPlanScreen, "the Plan screen reader is exported").toBeTypeOf("function");
  expect(loaded.readPlanStepDetail, "the household detail reader is exported").toBeTypeOf("function");
  return loaded as typeof import("../../lib/plans/screen");
}
async function snapshot(f: Fixture) {
  return Promise.all([f.db.select().from(plans), f.db.select().from(steps), f.db.select().from(planStepOrigins), f.db.select().from(planEvents), f.db.select().from(participants), f.db.select().from(memberships)]);
}
async function otherHome(f: Fixture) {
  return (await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/second", canonicalUrl: "https://example.com/second", savedByUserId: f.people.buyer, addressLine: "2 Main St" }).returning())[0];
}
async function manual(f: Fixture, title: string, on?: string, dealId: string | null = null) {
  const made = await createStep(f.people.buyer, f.search.id, { title, reason: "Household follow-up", ownerRole: "buyer", domain: "general", dealId });
  if (!made.ok) throw new Error(made.code);
  if (on) expect(await updateStep(f.people.partner, f.search.id, made.stepId, { dueOn: on })).toMatchObject({ ok: true });
  return made.stepId;
}

describe("docs/specs/plan.md — household screen and identity-free previews", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("repeated legacy GETs return a national preview without provisioning, events or repairs", async () => {
    const f = await commandFixture(), read = await api(), before = await snapshot(f);
    for (const actor of [f.people.buyer, f.people.partner]) {
      for (let i = 0; i < 2; i++) {
        const result = await read.readPlanScreen(actor, f.search.id);
        expect(result).toMatchObject({ ok: true, mode: "preview", searchName: "Home", context: null, activeHome: null, phase: "before_contract", built: false, household: true, revision: 0, canBuild: true, canRefresh: false });
        if (!result.ok || result.mode !== "preview") throw new Error("Expected preview");
        expect(result.preview.steps.some(row => row.title === "Review the buyer agreement and agent pay")).toBe(true);
        expect(result).not.toHaveProperty("counts");
      }
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it("another-home GET stays an identity-free preview until the real Use this home command commits", async () => {
    const f = await changesFixture(), b = await otherHome(f), read = await api(), before = await snapshot(f);
    const preview = await read.readPlanScreen(f.people.partner, f.search.id, b.id);
    expect(preview).toMatchObject({ ok: true, mode: "preview", context: { id: b.id }, activeHome: { id: f.home.id }, canUseHome: true, canBuild: false, canRefresh: false });
    expect(JSON.stringify(preview)).not.toMatch(/stepId|semanticKey|inputHash|completion|history|recordedByUserId|inputReferences/);
    expect(await snapshot(f)).toEqual(before);
    expect(await usePlanHome(f.people.partner, f.search.id, { ...mutation(), homeId: b.id, addressKey: addressKey(b) })).toMatchObject({ ok: true });
    const selected = await read.readPlanScreen(f.people.partner, f.search.id);
    expect(selected).toMatchObject({ ok: true, mode: "stored", context: { id: b.id } });
    if (!selected.ok || selected.mode !== "stored") throw new Error("Expected stored Plan");
    expect(selected.groups.earlier.find(row => row.id === f.step.id)).toMatchObject({ readOnlyReason: "inactive_context", canChange: false });
  });

  it("agents get previews only, including built Plans, and cannot open household Step detail", async () => {
    const f = await changesFixture(), read = await api();
    const privateId = await manual(f, "PRIVATE-STEP-CANARY");
    await transitionStep(f.people.partner, f.search.id, privateId, "complete", { ...mutation(), note: "PRIVATE-HISTORY-CANARY" });
    const before = await snapshot(f), result = await read.readPlanScreen(f.people.agent, f.search.id);
    expect(result).toMatchObject({ ok: true, mode: "preview", household: false, revision: null, canUseHome: false, canBuild: false, canRefresh: false });
    expect(result).not.toHaveProperty("groups"); expect(result).not.toHaveProperty("counts");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE-|stepId|semanticKey|inputHash|completion|history|recordedByUserId|inputReferences/);
    expect(JSON.stringify(result)).not.toContain(privateId);
    expect(await read.readPlanStepDetail(f.people.agent, f.search.id, privateId)).toEqual({ ok: false, code: "not_found" });
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["before build", "other home"])("retains declared document guidance as a public role in buyer and agent previews: %s", async mode => {
    const f = await commandFixture(), read = await api(), pack = reviewPack();
    vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true"); vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id); vi.stubEnv("RULES_ADMIN_EMAIL", "buyer@example.com");
    const code = "public.required.form.v9", task = { ...pack.rules[0], ruleId: "document.preview.guide", askRole: "title" as const, effect: { kind: "task" as const, label: "Review the declared public form", requiredDocumentCode: code } };
    const next = { ...pack, rules: [...pack.rules, task, { ...task, ruleId: "document.preview.later", phase: "post_close" as const }] };
    vi.spyOn(generationEvidence, "load").mockImplementation(async () => ({ packs: [next], checks: next.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const })) }));
    const lookup = { ...newLookup(Date.now()), status: "partial" as const, resolvedAt: new Date().toISOString() };
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: lookup }).where(eq(homes.id, f.home.id));
    let previewHome = f.home;
    if (mode === "other home") {
      expect(await usePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home) })).toMatchObject({ ok: true });
      previewHome = await otherHome(f);
      await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(previewHome), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: lookup }).where(eq(homes.id, previewHome.id));
    }
    const before = await snapshot(f);
    for (const actor of [f.people.buyer, f.people.agent]) {
      const result = await read.readPlanScreen(actor, f.search.id, previewHome.id);
      expect(result).toMatchObject({ ok: true, mode: "preview", built: mode === "other home" });
      if (!result.ok || result.mode !== "preview") throw new Error("Expected preview");
      expect(result.preview.steps.find(row => row.source.pin?.ruleId === task.ruleId)).toMatchObject({ requiredDocumentRole: "title company" });
      expect(result.preview.later.find(row => row.source.pin?.ruleId === "document.preview.later")).toMatchObject({ requiredDocumentRole: "title company" });
      expect(result.preview.later.find(row => row.title === "Check homestead filing after closing")).toMatchObject({ requiredDocumentRole: null });
      for (const row of [...result.preview.steps, ...result.preview.later]) {
        expect(row).not.toHaveProperty("id");
        expect(JSON.stringify(row)).not.toMatch(/stepId|semanticKey|inputHash|completion|history|recordedByUserId|inputReferences|requiredDocumentCode|"inputs"|"convention"/);
        expect(JSON.stringify(row)).not.toContain(code);
      }
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it("retains full public period and gap text in household and agent previews without Step identities or raw inputs", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack(), b = await otherHome(f);
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(b), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: f.home.jurisdictionLookup }).where(eq(homes.id, b.id));
    const statement = "Public period guidance for the household. ".repeat(12), anchorLabel = "Public planning anchor ".repeat(9).slice(0, 190);
    f.setPack({ ...pack, release: 2, facts: pack.facts.map(fact => ({ ...fact, label: anchorLabel })), rules: [...pack.rules, { ...pack.rules[0], version: 2, statement }] });
    const before = await snapshot(f);
    for (const actor of [f.people.buyer, f.people.partner, f.people.agent]) {
      const result = await read.readPlanScreen(actor, f.search.id, b.id);
      if (!result.ok || result.mode !== "preview") throw new Error("Expected preview");
      const guide = result.preview.steps.find(row => row.source.pin?.ruleVersion === "2");
      expect(guide?.title).toHaveLength(200);
      expect(guide).toMatchObject({ fullText: statement });
      const gap = result.preview.steps.find(row => row.title.startsWith("Not on file: confirm Public planning anchor"));
      expect(gap?.title).toHaveLength(200);
      expect(gap).toMatchObject({ fullText: `Not on file: confirm ${anchorLabel} with your agent.` });
      expect(result.preview.later.find(row => row.title === "Check homestead filing after closing")).toMatchObject({ fullText: "Check homestead filing after closing" });
      for (const row of [...result.preview.steps, ...result.preview.later]) {
        expect(row).not.toHaveProperty("id");
        expect(JSON.stringify(row)).not.toMatch(/stepId|semanticKey|inputHash|completion|history|recordedByUserId|inputReferences|"inputs"|"convention"/);
      }
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["family", "other", "removed", "fenced"] as const)("denies %s before returning any Plan payload or counts", async kind => {
    const f = await changesFixture(), read = await api();
    if (kind === "removed") await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    if (kind === "fenced") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    const actor = kind === "removed" ? f.people.partner : kind === "fenced" ? f.people.buyer : f.people[kind];
    const before = await snapshot(f);
    expect(await read.readPlanScreen(actor, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await read.readPlanStepDetail(actor, f.search.id, f.step.id)).toEqual({ ok: false, code: "not_found" });
    expect(await snapshot(f)).toEqual(before);
  });

  it("denies real foreign searches and foreign preview homes without returning national fallback payload", async () => {
    const f = await changesFixture(), read = await api();
    const foreign = await createSearch(f.people.other, "Other household");
    if (!foreign.ok) throw new Error(foreign.code);
    const [home] = await f.db.insert(homes).values({ searchId: foreign.searchId, source: "other", sourceUrl: "https://example.com/foreign", canonicalUrl: "https://example.com/foreign", savedByUserId: f.people.other, addressLine: "Foreign address" }).returning();
    expect(await read.readPlanScreen(f.people.buyer, foreign.searchId)).toEqual({ ok: false, code: "not_found" });
    expect(await read.readPlanScreen(f.people.buyer, f.search.id, home.id)).toEqual({ ok: false, code: "not_found" });
    expect(await read.readPlanStepDetail(f.people.buyer, foreign.searchId, f.step.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("fixes the active Deal home, disallows Use on another-home preview, and never reconciles stale participation", async () => {
    const f = await changesFixture(), b = await otherHome(f), read = await api();
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const assigned = await createStep(f.people.buyer, f.search.id, { title: "Agent work", reason: "Review", ownerRole: "agent", assignedUserId: f.people.agent, domain: "general", dealId: deal.dealId });
    if (!assigned.ok) throw new Error(assigned.code);
    await f.db.update(participants).set({ legacyInviteEpoch: crypto.randomUUID() }).where(eq(participants.dealId, deal.dealId));
    const before = await snapshot(f);
    expect(await read.readPlanScreen(f.people.partner, f.search.id)).toMatchObject({ ok: true, mode: "stored", phase: "under_contract", context: { id: f.home.id } });
    expect(await read.readPlanScreen(f.people.partner, f.search.id, b.id)).toMatchObject({ ok: true, mode: "preview", context: { id: b.id }, activeHome: { id: f.home.id }, canUseHome: false });
    expect(await snapshot(f)).toEqual(before);
  });

  it("honours manual dates, treats legacy dates as unresolved, and keeps every gap in ordering group five", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime("2026-11-20T17:00:00Z");
    const f = await changesFixture(), read = await api();
    await f.db.update(user).set({ name: "Partner" }).where(eq(user.id, f.people.partner));
    const past = await manual(f, "Manual past", "2026-11-18"), today = await manual(f, "Manual today", "2026-11-20"), future = await manual(f, "Manual future", "2026-11-23");
    const legacy = await createStep(f.people.buyer, f.search.id, { title: "Legacy", reason: "Review", ownerRole: "buyer", domain: "general", dueOn: "2026-01-01" });
    if (!legacy.ok) throw new Error(legacy.code);
    const [gap] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.originKind, "gap"));
    await updateStep(f.people.partner, f.search.id, gap.stepId, { dueOn: "2020-01-01" });
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const ids = [past, today, future, legacy.stepId, gap.stepId];
    expect(result.groups.open.filter(row => ids.includes(row.id)).map(row => row.id)).toEqual(ids);
    expect(result.groups.open.find(row => row.id === past)).toMatchObject({ orderingGroup: 1, dueState: "past_due", date: { kind: "manual", attribution: { actor: "Partner" } } });
    expect(result.groups.open.find(row => row.id === legacy.stepId)).toMatchObject({ orderingGroup: 4, dueState: null, date: { kind: "legacy" } });
    expect(result.groups.open.find(row => row.id === gap.stepId)).toMatchObject({ orderingGroup: 5, dueState: null });
  });

  it.each(["legacy first", "proposal ties"] as const)("orders group four by %s without treating proposed arithmetic as a deadline", async mode => {
    const f = await changesFixture(), read = await api(), pack = f.pack(), source = pack.rules[0];
    if (source.effect.kind !== "period" || !("offset" in source.effect)) throw new Error("Expected offset period fixture");
    const effect = source.effect;
    const next = { ...pack, release: 2, rules: [...pack.rules, ...[["alpha", 20], ["zeta", 1]].map(([name, days]) => ({ ...source, ruleId: `PA.${name}.proposal`, effect: { ...effect, offset: { ...effect.offset, days: Number(days) } } }))] };
    f.setPack(next);
    await f.db.insert(statePackReleases).values({ state: next.state, release: next.release, schemaVersion: 1, fixtureOnly: false, pack: next, contentHash: hash(next) }).onConflictDoNothing();
    const { saveIntake } = await import("@/lib/plans/intake");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
    await f.db.update(steps).set({ dueOn: "2030-01-01" }).where(eq(steps.id, f.step.id));
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const keys = mode === "legacy first" ? ["PA.plan.review", "PA.alpha.proposal", "PA.zeta.proposal"] : ["PA.alpha.proposal", "PA.zeta.proposal"];
    const selected = result.groups.open.filter(row => row.origin && keys.includes(row.origin.semanticKey));
    expect(selected.every(row => row.orderingGroup === 4)).toBe(true);
    expect(selected.map(row => row.origin?.semanticKey)).toEqual(keys);
  });

  it("orders national templates before a same-phase state gap instead of mixing template and topic scales", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack(), source = pack.rules[0];
    if (source.effect.kind !== "period") throw new Error("Expected period fixture");
    f.setPack({ ...pack, release: 2, facts: [...pack.facts, { key: "events.reviewReceived", type: "event", label: "Review received", countsFromKey: "disclosure_received", askRole: "agent" }],
      rules: [...pack.rules, { ...source, ruleId: "PA.review.tie", topic: "attorney_review", effect: { ...source.effect, anchor: "events.reviewReceived" } }] });
    const { generatePlan } = await import("@/lib/plans/generation");
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const selected = result.groups.open.filter(row => row.orderingGroup === 5 && (row.origin?.kind === "national" || row.title.includes("Review received")));
    expect(selected.map(row => row.origin?.kind)).toEqual(["national", "national", "national", "national", "gap"]);
    expect(selected.slice(0, 4).map(row => row.origin?.semanticKey)).toEqual(["buyer_agreement", "cash_to_close", "assistance", "title_contact"]);
  });

  it("keeps Next up empty when main work exists but none is actionable", async () => {
    const f = await changesFixture(), read = await api();
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(read.chooseNextPlanStep, "the pure Next-up projection is exported").toBeTypeOf("function");
    const row = result.groups.open[0], blocked = { ...row, canChange: false }, after = { ...row, id: crypto.randomUUID() };
    expect(read.chooseNextPlanStep([blocked], [after])).toBeNull();
    expect(read.chooseNextPlanStep([], [after])).toBe(after);
    expect(read.chooseNextPlanStep([row], [after])).toBe(row);
  });

  it.each([false, true])("loads both current and earlier-home rule sources when the old geography is masked: %s", async masked => {
    const f = await changesFixture(), read = await api(), pa = f.pack(), b = await otherHome(f);
    const md = { ...pa, state: "MD", rules: pa.rules.map(rule => ({ ...rule, ruleId: rule.ruleId.replace(/^PA\./, "MD."), scope: { state: "MD" } })), countyTimeZones: [{ ...pa.countyTimeZones[0], countyFips: "24031" }] };
    const loader = vi.mocked(generationEvidence.load).mockImplementation(async (_tx, state) => {
      const packs = state === "PA" ? [pa] : state === "MD" ? [md] : [];
      return { packs, checks: packs.flatMap(pack => pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }))) };
    });
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(b), jurisdictionState: "MD", stateFips: "24", countyFips: "24031", countyName: "Montgomery", jurisdictionLookup: f.home.jurisdictionLookup }).where(eq(homes.id, b.id));
    expect(await usePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: b.id, addressKey: addressKey(b) })).toMatchObject({ ok: true });
    if (masked) await f.db.update(homes).set({ addressLine: "Changed address without fresh geography" }).where(eq(homes.id, f.home.id));
    loader.mockClear();
    const before = await snapshot(f), result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.groups.earlier.find(row => row.id === f.step.id)?.source).toMatchObject({ pin: { ruleId: "PA.plan.review", ruleVersion: "1" }, originalStatus: "AI-drafted", status: "AI-drafted", checkStatus: "pass" });
    expect(result.groups.open.find(row => row.source.pin?.ruleId === "MD.plan.review")?.source).toMatchObject({ originalStatus: "AI-drafted", status: "AI-drafted" });
    expect(loader.mock.calls.map(call => call[1]).sort()).toEqual(["MD", "PA"]);
    if (masked) {
      const preview = await read.readPlanScreen(f.people.agent, f.search.id, f.home.id);
      if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
      expect(preview.preview.steps.every(row => row.source.pin === null)).toBe(true);
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it("retains registered pinned source metadata after updateHome clears all geography without restoring current facts", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    const historicalRule = { ...pack.rules[0], ruleId: "registered.historical.guide" };
    const registered = { ...pack, release: 501, rules: [...pack.rules, historicalRule] };
    f.setPack(registered);
    const [release] = await f.db.insert(statePackReleases).values({ state: registered.state, release: registered.release, schemaVersion: 1, fixtureOnly: false, pack: registered, contentHash: hash(registered) }).returning();
    await f.db.transaction(async tx => {
      await tx.insert(stateRules).values({ ruleId: historicalRule.ruleId, effectiveAt: historicalRule.effectiveAt });
      await tx.insert(stateRuleVersions).values({ ruleId: historicalRule.ruleId, version: historicalRule.version, envelope: historicalRule, contentHash: ruleContentHash(historicalRule), packId: release.id, origin: "import" });
    });
    const { generatePlan } = await import("@/lib/plans/generation");
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    const historical = (await f.db.select().from(steps).where(eq(steps.planId, f.plan.id))).find(row => row.sourceRuleKey === historicalRule.ruleId);
    expect(historical).toBeDefined();
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { addressLine: "Changed address without a geography lookup" })).toMatchObject({ ok: true });
    const [changed] = await f.db.select().from(homes).where(eq(homes.id, f.home.id));
    expect(changed).toMatchObject({ jurisdictionState: null, jurisdictionAddressKey: null, countyFips: null, jurisdictionLookup: null });
    const loader = vi.mocked(generationEvidence.load).mockImplementation(async (_tx, state) => ({ packs: state === "PA" ? [registered] : [], checks: state === "PA" ? registered.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const })) : [] }));
    loader.mockClear();
    const before = await snapshot(f), result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.groups.earlier.find(row => row.id === historical!.id)).toMatchObject({ canConfirmDate: false, readOnlyReason: "inactive_context", source: { pin: { ruleId: historicalRule.ruleId, ruleVersion: "1" }, originalStatus: "AI-drafted", status: "AI-drafted", checkStatus: "pass" } });
    expect(loader.mock.calls.map(call => call[1])).toEqual(["PA"]);
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, historical!.id)).toMatchObject({ ok: true, row: { source: { originalStatus: "AI-drafted", status: "AI-drafted" } } });
    const queries: string[] = [], logged = drizzle((f.db as unknown as { $client: PGlite }).$client, { schema, logger: { logQuery(query) { queries.push(query); } } });
    loader.mockClear(); setTestDb(logged as unknown as AppDatabase);
    try {
      const preview = await read.readPlanScreen(f.people.agent, f.search.id);
      if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
      expect(preview.preview.steps.every(row => row.source.pin === null)).toBe(true);
      expect(preview.preview.guidance).toBe(planCopy.noLocation);
      expect(loader.mock.calls.map(call => call[1])).toEqual([null]);
      expect(queries.filter(query => /from "steps"/.test(query))).toHaveLength(0);
    } finally { setTestDb(f.db); }
    expect(await snapshot(f)).toEqual(before);
  });

  it("keeps closed unfinished work actionable after main work, closed done in Completed, and terminated work Earlier", async () => {
    const f = await changesFixture(), read = await api();
    const closed = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!closed.ok) throw new Error(closed.code);
    const after = await manual(f, "After closing", "2026-11-01", closed.dealId), done = await manual(f, "Closed done", undefined, closed.dealId);
    await transitionStep(f.people.buyer, f.search.id, done, "complete", mutation());
    await closeDeal(f.people.buyer, f.search.id, closed.dealId, "2026-11-02");
    const terminated = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-03" });
    if (!terminated.ok) throw new Error(terminated.code);
    const earlier = await manual(f, "Terminated", undefined, terminated.dealId);
    await terminateDeal(f.people.buyer, f.search.id, terminated.dealId, "2026-11-04");
    let result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.groups.afterClosing.map(row => row.id)).toEqual([after]);
    expect(result.groups.completed.some(row => row.id === done)).toBe(true);
    expect(result.groups.earlier.find(row => row.id === earlier)).toMatchObject({ canChange: false, readOnlyReason: "terminated" });
    expect(result.nextUp?.dealId).toBeNull();
    for (const step of await f.db.select().from(steps).where(isNull(steps.dealId))) await transitionStep(f.people.buyer, f.search.id, step.id, "complete", { ...mutation(), note: "Reviewed" });
    result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.nextUp?.id).toBe(after);
  });

  it("leads with active Deal work before Before-contract work and preserves date order in each section", async () => {
    const f = await changesFixture(), read = await api();
    const beforePast = await manual(f, "Before contract past", "2020-01-01"), beforeFuture = await manual(f, "Before contract future", "2030-01-01");
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const activePast = await manual(f, "Active contract past", "2021-01-01", deal.dealId), activeFuture = await manual(f, "Active contract future", "2031-01-01", deal.dealId);
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const ids = [activePast, activeFuture, beforePast, beforeFuture];
    expect(result.groups.open.filter(row => ids.includes(row.id)).map(row => row.id)).toEqual(ids);
    expect(result.nextUp?.id).toBe(activePast);
  });

  it.each([["needs-re-check", false], ["needs-re-check", true], ["retired", false], ["retired", true]] as const)("preserves original verification badges when the trusted exact pin is %s and previously confirmed is %s", async (status, confirmed) => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    const reviewer = { userId: f.people.buyer, displayName: "Reviewer", confirmedAt: "2026-11-01T00:00:00Z", basis: "Reviewed exact pinned evidence" };
    f.setPack({ ...pack, rules: [{ ...pack.rules[0], status, reviewer: confirmed ? reviewer : null, lastVerifiedAt: "2026-11-02T00:00:00Z" }] });
    const result = await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id);
    expect(result).toMatchObject({ ok: true, row: { source: { originalStatus: confirmed ? "Confirmed" : "AI-drafted", status } } });
  });

  it.each(["interval", "annual"] as const)("docs/specs/state-rules.md: warns only for overdue %s dependencies of the exact pinned source, including completed work", async mode => {
    if (mode === "annual") { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-07-01T12:00:00Z")); }
    const f = await changesFixture(), read = await api(), rule = f.pack().rules[0];
    await f.db.transaction(async tx => {
      // App reset deliberately retains immutable RULES rows. The two window
      // cases share identical published fixture content, not a rewritten pin.
      const prior = await tx.select().from(stateRuleVersions).where(eq(stateRuleVersions.ruleId, rule.ruleId)).orderBy(stateRuleVersions.version);
      if (prior.length) {
        expect(prior.map(version => version.envelope)).toEqual([1, 2].map(version => ({ ...rule, version })));
        for (const version of [1, 2]) {
          const updated = await tx.update(ruleSources).set({ lastSuccessAt: mode === "annual" ? new Date("2027-06-30T12:00:00Z") : null, nextDueAt: new Date(version === 1 ? "2099-01-01T00:00:00Z" : "2020-01-01T00:00:00Z") }).where(eq(ruleSources.sourceId, `pinned-source-${version}`)).returning();
          expect(updated).toHaveLength(1);
        }
        return;
      }
      await tx.insert(stateRules).values({ ruleId: rule.ruleId, effectiveAt: rule.effectiveAt });
      await tx.insert(stateRuleVersions).values([1, 2].map(version => ({ ruleId: rule.ruleId, version, envelope: { ...rule, version }, contentHash: hash({ ...rule, version }), origin: "import" })));
      for (const version of [1, 2]) {
        const sourceId = `pinned-source-${version}`, snapshotHash = hash(sourceId);
        await tx.insert(ruleSources).values({ sourceId, canonicalUrl: `https://agency.example.gov/${version}`, publisher: "Synthetic public agency", rights: "public_government", permissionNotes: "Synthetic public fixture", allowedHost: "agency.example.gov", allowedPath: `/${version}`, lastSuccessAt: mode === "annual" ? new Date("2027-06-30T12:00:00Z") : null, nextDueAt: new Date(version === 1 ? "2099-01-01T00:00:00Z" : "2020-01-01T00:00:00Z") });
        await tx.insert(ruleSourceSnapshots).values({ sourceId, hash: snapshotHash, normalizedText: "Public rule evidence", fetchedAt: new Date("2019-01-01T00:00:00Z"), pageMap: [] });
        await tx.insert(ruleVersionSources).values({ ruleId: rule.ruleId, version, sourceId, snapshotHash, quote: "Public rule evidence", locator: { kind: "text", start: 0, end: 20 } });
      }
    });
    expect(await transitionStep(f.people.buyer, f.search.id, f.step.id, "complete", { ...mutation(), note: "Reviewed" })).toMatchObject({ ok: true });
    let result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.groups.completed.find(row => row.id === f.step.id)?.source.warnings).not.toContain("Source check overdue");
    if (mode === "annual") vi.setSystemTime(new Date("2027-07-02T00:00:00Z"));
    else await f.db.update(ruleSources).set({ nextDueAt: new Date("2020-01-01T00:00:00Z") }).where(eq(ruleSources.sourceId, "pinned-source-1"));
    const before = await f.db.select().from(ruleSources);
    result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    expect(result.groups.completed.find(row => row.id === f.step.id)?.source.warnings).toContain("Source check overdue");
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, row: { source: { originalStatus: "AI-drafted", status: "AI-drafted", warnings: expect.arrayContaining(["Source check overdue"]) } } });
    const preview = await read.readPlanScreen(f.people.agent, f.search.id);
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    expect(preview.preview.steps.find(row => row.source.pin?.ruleId === rule.ruleId)?.source.warnings).toContain("Source check overdue");
    expect(await f.db.select().from(ruleSources)).toEqual(before);
  });

  it("keeps exact pinned source status and unknown health honest, and puts completion history only in detail", async () => {
    const f = await changesFixture(), read = await api();
    const old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, status: "Confirmed" }] });
    const manualId = await manual(f, "PRIVATE-DETAIL-CANARY");
    await transitionStep(f.people.partner, f.search.id, manualId, "complete", { ...mutation(), note: "PRIVATE-NOTE-CANARY" });
    const result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const all = [...result.groups.open, ...result.groups.completed];
    expect(all.find(row => row.id === f.step.id)?.source).toMatchObject({ pin: { ruleId: "PA.plan.review", ruleVersion: "1" }, originalStatus: "AI-drafted", status: "AI-drafted", checkStatus: "pass" });
    expect(all.find(row => row.id === manualId)?.source).toMatchObject({ originalStatus: null, status: null, checkStatus: null });
    expect(JSON.stringify(result)).not.toContain("PRIVATE-NOTE-CANARY");
    expect(JSON.stringify(result)).not.toMatch(/countingConvention|inputReferences|generatedFields|inputHash/);
    const detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, manualId);
    expect(detail).toMatchObject({ ok: true, mode: "stored", row: { id: manualId }, completion: { history: expect.arrayContaining([expect.objectContaining({ note: "PRIVATE-NOTE-CANARY" })]) } });
  });

  it("projects real confirmed dates and attribution without returning their raw input maps", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    await f.db.update(user).set({ name: "Partner" }).where(eq(user.id, f.people.partner));
    await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
    const { saveIntake } = await import("@/lib/plans/intake");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
    const proposed = await readStepDateProposal(f.people.partner, f.search.id, f.step.id);
    if (!proposed.ok || !proposed.expectedProposalHash) throw new Error("Expected date proposal");
    expect(await confirmStepDate(f.people.partner, f.search.id, f.step.id, { ...mutation(), expectedVersion: proposed.expectedVersion, expectedProposalHash: proposed.expectedProposalHash })).toMatchObject({ ok: true });
    const before = await snapshot(f), result = await read.readPlanScreen(f.people.buyer, f.search.id);
    if (!result.ok || result.mode !== "stored") throw new Error("Expected stored Plan");
    const row = result.groups.open.find(row => row.id === f.step.id)!;
    expect(row.date).toMatchObject({ kind: "confirmed", on: "2026-11-07", zone: "America/New_York", attribution: { actor: "Partner" }, derivation: expect.arrayContaining([{ label: "Days", value: "5" }]) });
    expect(JSON.stringify(row)).not.toMatch(/countingConvention|inputHash|"inputs"/);
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["legacy", "manual"] as const)("offers explicit confirmation for an eligible exact pin while preserving its %s date display", async kind => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
    await f.db.update(user).set({ name: "Partner" }).where(eq(user.id, f.people.partner));
    const { saveIntake } = await import("@/lib/plans/intake");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
    if (kind === "manual") expect(await updateStep(f.people.partner, f.search.id, f.step.id, { dueOn: "2030-01-01" })).toMatchObject({ ok: true });
    else await f.db.update(steps).set({ dueOn: "2030-01-01" }).where(eq(steps.id, f.step.id));
    const fresh = await readStepDateProposal(f.people.partner, f.search.id, f.step.id);
    expect(fresh).toMatchObject({ ok: true, eligible: true, proposal: { on: "2026-11-07" } });
    const before = await snapshot(f), detail = await read.readPlanStepDetail(f.people.partner, f.search.id, f.step.id);
    if (!detail.ok) throw new Error("Expected detail");
    expect(detail.row).toMatchObject({ dueOn: "2030-01-01", date: { kind, on: "2030-01-01", attribution: kind === "manual" ? { actor: "Partner", at: expect.any(String) } : null } });
    const html = renderToStaticMarkup(createElement(StepActionControls, { searchId: f.search.id, stepId: f.step.id, expectedVersion: detail.completion.version, canConfirmDate: detail.row.canConfirmDate, canRemove: detail.row.canRemove }));
    expect(html).toContain("Confirm date");
    expect(detail.row.canConfirmDate).toBe(true);
    const screen = await read.readPlanScreen(f.people.partner, f.search.id);
    if (!screen.ok || screen.mode !== "stored") throw new Error("Expected stored Plan");
    expect(screen.groups.open.find(row => row.id === f.step.id)).toMatchObject({ canConfirmDate: true, date: { kind, on: "2030-01-01" } });
    expect(await snapshot(f)).toEqual(before);
  });

  it("withholds confirmation for read-only, fenced, ineligible and unsourced work", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
    const { saveIntake } = await import("@/lib/plans/intake");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
    const unsourced = await manual(f, "Household date", "2030-01-01");
    expect(await readStepDateProposal(f.people.buyer, f.search.id, unsourced)).toMatchObject({ ok: false, code: "date_ineligible" });
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, unsourced)).toMatchObject({ ok: true, row: { canConfirmDate: false, date: { kind: "manual" } } });
    f.setPack({ ...pack, rules: pack.rules.map(rule => ({ ...rule, status: "needs-re-check" })) });
    expect(await readStepDateProposal(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, eligible: false });
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, row: { canConfirmDate: false } });
    f.setPack(pack);
    expect(await readStepDateProposal(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, eligible: true, proposal: { on: "2026-11-07" } });
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, row: { canConfirmDate: true } });
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    expect(await readStepDateProposal(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: false, code: "step_read_only" });
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id)).toMatchObject({ ok: true, row: { canConfirmDate: false, readOnlyReason: "earlier" } });
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("presents the fresh proposal with full safe derivation labels and no database work", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
    const { saveIntake } = await import("@/lib/plans/intake");
    await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } });
    const prepared = await readStepDateProposal(f.people.buyer, f.search.id, f.step.id);
    if (!prepared.ok || !prepared.proposal) throw new Error("Expected proposal");
    expect(read.presentPlanDateProposal, "the shared pure date presenter is exported").toBeTypeOf("function");
    const view = read.presentPlanDateProposal(prepared.proposal);
    expect(view).toMatchObject({ kind: "proposed", on: "2026-11-07", zone: "America/New_York" });
    expect(view.derivation).toEqual(expect.arrayContaining([
      { label: "Anchor", value: "events.contractEffective" }, { label: "Counts from", value: "2026-11-02" },
      { label: "Direction", value: "after" }, { label: "Include anchor", value: "false" }, { label: "Day basis", value: "calendar" },
      { label: "Days", value: "5" }, { label: "Calendar coverage", value: null }, { label: "Roll", value: "none" },
      { label: "Input provenance (events.contractEffective)", value: "household_confirmed" },
    ]));
    expect(view.derivation.some(row => row.label === "Input as of (events.contractEffective)" && row.value !== null)).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/inputHash|recordedByUserId|"inputs"|"convention"/);
    expect(read.presentPlanDateProposal(null, ["Confirm the anchor"])).toMatchObject({ kind: "unresolved", on: null, missing: ["Confirm the anchor"] });
  });

  it("projects known exact-calendar coverage for fresh consent, accepted dates and previews while rejecting another version", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack(), source = pack.rules[0];
    if (source.effect.kind !== "period") throw new Error("Expected period fixture");
    const calendar = { calendarId: "public.exact.calendar", version: 7, coverageStart: "2026-01-01", coverageEnd: "2027-12-31" };
    const guide = { ...source, ruleId: "period.calendar.coverage", effect: { ...source.effect, calendarId: calendar.calendarId, calendarVersion: calendar.version } };
    const next = { ...pack, release: 602, rules: [...pack.rules, guide], calendars: [{ ...calendar, weekendDays: [0, 6], holidays: [], citations: source.citations }] };
    f.setPack(next);
    await f.db.insert(statePackReleases).values({ state: next.state, release: next.release, schemaVersion: 1, fixtureOnly: false, pack: next, contentHash: hash(next) });
    const { saveIntake } = await import("@/lib/plans/intake");
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on: "2026-11-02", at: null, zone: null } } })).toMatchObject({ ok: true });
    const step = (await f.db.select().from(steps).where(eq(steps.planId, f.plan.id))).find(row => row.sourceRuleKey === guide.ruleId);
    if (!step) throw new Error("Expected calendar Step");
    const fresh = await readStepDateProposal(f.people.buyer, f.search.id, step.id);
    if (!fresh.ok || !fresh.eligible || !fresh.proposal?.on || !fresh.expectedProposalHash) throw new Error("Expected resolved proposal");
    expect(read.presentPlanDateProposal(fresh.proposal, [], { ...calendar, version: 8 }).derivation).toContainEqual({ label: "Calendar coverage", value: null });
    expect(read.presentPlanDateProposal(fresh.proposal).derivation).toContainEqual({ label: "Calendar coverage", value: null });
    const expected = { label: "Calendar coverage", value: "2026-01-01 – 2027-12-31" };
    const detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id);
    if (!detail.ok) throw new Error("Expected detail");
    expect(detail.row.date.derivation).toContainEqual(expected);
    expect(detail.dateCalendar).toEqual(calendar);
    expect(read.presentPlanDateProposal(fresh.proposal, [], detail.dateCalendar).derivation).toContainEqual(expected);
    expect(await confirmStepDate(f.people.buyer, f.search.id, step.id, { ...mutation(), expectedVersion: fresh.expectedVersion, expectedProposalHash: fresh.expectedProposalHash })).toMatchObject({ ok: true });
    const accepted = await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id);
    expect(accepted).toMatchObject({ ok: true, row: { date: { kind: "confirmed", derivation: expect.arrayContaining([expected]) } } });
    const [stored] = await f.db.select().from(steps).where(eq(steps.id, step.id));
    expect(stored.countingConvention).not.toHaveProperty("calendarCoverage");
    const preview = await read.readPlanScreen(f.people.agent, f.search.id);
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    const row = preview.preview.steps.find(row => row.source.pin?.ruleId === guide.ruleId);
    expect(row?.date.derivation).toContainEqual(expected);
    expect(JSON.stringify(row)).not.toMatch(/recordedByUserId|"inputs"|"convention"|inputHash/);
  });

  it("uses the document guard to suppress a removed source quote and metadata", async () => {
    const f = await changesFixture(), read = await api();
    const doc = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "PRIVATE-SOURCE-TITLE" });
    if (!doc.ok) throw new Error(doc.code);
    const made = await createStep(f.people.buyer, f.search.id, { title: "Document work", reason: "Review", ownerRole: "buyer", domain: "general", sourceKind: "document", sourceDocumentId: doc.documentId, sourceQuote: "PRIVATE-DOCUMENT-QUOTE", sourceLocator: "PRIVATE-LOCATOR" });
    if (!made.ok) throw new Error(made.code);
    expect(await deleteDocument(f.people.buyer, f.search.id, doc.documentId)).toMatchObject({ ok: true });
    const result = await read.readPlanStepDetail(f.people.buyer, f.search.id, made.stepId);
    expect(result).toMatchObject({ ok: true, row: { source: { kind: "document", available: false, quote: null, locator: null } } });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE-SOURCE-TITLE|PRIVATE-DOCUMENT-QUOTE|PRIVATE-LOCATOR/);
  });

  it("labels attached metadata without exposing private file locators or claiming provider availability", async () => {
    const f = await changesFixture(), read = await api(), id = await manual(f, "Review household metadata");
    const doc = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Metadata only" });
    if (!doc.ok) throw new Error(doc.code);
    expect(await attachDocument(f.people.buyer, f.search.id, id, doc.documentId)).toMatchObject({ ok: true });
    const before = await snapshot(f), detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, id);
    expect(detail).toMatchObject({ ok: true, documents: [{ title: "Metadata only", available: true, metadataOnly: true }], requiredDocumentRole: null });
    expect(JSON.stringify(detail)).not.toMatch(/storageRef|byteSize|contentSha256/);
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["buyer_agreement", "public.required.form.v9"])("keeps declared document-code guidance without inferring availability from CORE type or storage pointers: %s", async code => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    const task = { ...pack.rules[0], ruleId: "document.required.guide", askRole: "title" as const, effect: { kind: "task" as const, label: "Review the buyer agreement", requiredDocumentCode: code } };
    f.setPack({ ...pack, release: 703, rules: [...pack.rules, task] });
    const { generatePlan } = await import("@/lib/plans/generation");
    expect(await generatePlan(f.people.buyer, f.search.id, mutation(), "refresh")).toMatchObject({ ok: true });
    const step = (await f.db.select().from(steps).where(eq(steps.planId, f.plan.id))).find(row => row.sourceRuleKey === task.ruleId);
    if (!step) throw new Error("Expected generated task");
    expect(await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id)).toMatchObject({ ok: true, row: { origin: { requiredDocumentCode: code } }, requiredDocumentRole: "title company" });
    const metadata = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Agreement metadata" });
    const wrongType = await createDocument(f.people.buyer, f.search.id, { type: "purchase_contract", title: "Other document" });
    const file = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Referenced agreement" });
    if (!metadata.ok || !wrongType.ok || !file.ok) throw new Error("Expected document metadata");
    // Commands no longer accept storage fields (docs/specs/documents.md, RLT-60a); publication writes
    // them. The fixture stands in for a published file by writing the stored locator directly.
    await f.db.update(documents).set({ storageRef: "PRIVATE-OTHER-FILE-LOCATOR" }).where(eq(documents.id, wrongType.documentId));
    await f.db.update(documents).set({ storageRef: "PRIVATE-AGREEMENT-FILE-LOCATOR" }).where(eq(documents.id, file.documentId));
    expect(await attachDocument(f.people.buyer, f.search.id, step.id, metadata.documentId)).toMatchObject({ ok: true });
    expect(await attachDocument(f.people.buyer, f.search.id, step.id, wrongType.documentId)).toMatchObject({ ok: true });
    let detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id);
    expect(detail).toMatchObject({ ok: true, requiredDocumentRole: "title company", documents: expect.arrayContaining([{ title: "Agreement metadata", available: true, metadataOnly: true }]) });
    expect(await attachDocument(f.people.buyer, f.search.id, step.id, file.documentId)).toMatchObject({ ok: true });
    detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id);
    expect(detail).toMatchObject({ ok: true, requiredDocumentRole: "title company", documents: expect.arrayContaining([{ title: "Referenced agreement", available: true, metadataOnly: false }]) });
    expect(JSON.stringify(detail)).not.toMatch(/PRIVATE-.*FILE-LOCATOR|storageRef|byteSize|contentSha256/);
    expect(await attachDocument(f.people.family, f.search.id, step.id, file.documentId)).toMatchObject({ ok: false, code: "not_found" });
    expect(await read.readPlanStepDetail(f.people.agent, f.search.id, step.id)).toEqual({ ok: false, code: "not_found" });
    expect(await deleteDocument(f.people.buyer, f.search.id, file.documentId)).toMatchObject({ ok: true });
    const before = await snapshot(f);
    detail = await read.readPlanStepDetail(f.people.buyer, f.search.id, step.id);
    expect(detail).toMatchObject({ ok: true, requiredDocumentRole: "title company", documents: expect.arrayContaining([{ title: null, available: false, metadataOnly: true }]) });
    expect(await snapshot(f)).toEqual(before);
  });

  it("retains canonical ambiguous-replacement notices in preview and stored screens", async () => {
    const f = await changesFixture(), read = await api(), pack = f.pack();
    f.setPack({ ...pack, release: 2, rules: [...pack.rules, ...["first", "second"].map(suffix => ({ ...pack.rules[0], ruleId: `PA.successor.${suffix}`, replacesRuleIds: ["PA.plan.review"] }))] });
    const preview = await read.readPlanScreen(f.people.agent, f.search.id);
    expect(preview).toMatchObject({ ok: true, mode: "preview", preview: { reviewGaps: [planCopy.ambiguousReplacement] } });
    expect(await read.readPlanScreen(f.people.buyer, f.search.id)).toMatchObject({ ok: true, mode: "stored", reviewGaps: [planCopy.ambiguousReplacement] });
  });

  it("batches list source/date reads rather than issuing one query per Step", async () => {
    const f = await changesFixture(), read = await api();
    async function addDocumentStep(index: number) {
      const doc = await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: `Document ${index}` });
      if (!doc.ok) throw new Error(doc.code);
      return createStep(f.people.buyer, f.search.id, { title: `Document work ${index}`, reason: "Review", ownerRole: "buyer", domain: "general", sourceKind: "document", sourceDocumentId: doc.documentId, sourceQuote: "Household excerpt" });
    }
    await addDocumentStep(0);
    const queries: string[] = [], logged = drizzle((f.db as unknown as { $client: PGlite }).$client, { schema, logger: { logQuery(query) { queries.push(query); } } });
    setTestDb(logged as unknown as AppDatabase);
    try {
      await read.readPlanScreen(f.people.buyer, f.search.id);
      const first = queries.length;
      for (let i = 1; i <= 8; i++) await addDocumentStep(i);
      queries.length = 0;
      await read.readPlanScreen(f.people.buyer, f.search.id);
      expect(queries.length).toBe(first);
      expect(queries.filter(query => /from "documents"/.test(query))).toHaveLength(1);
    } finally { setTestDb(f.db); }
  });
});
