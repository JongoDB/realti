import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { RuleSource } from "@/components/realti/rule-source";
import { deals, homes, memberships, participants, planEvents, plans, planStepOrigins, searches, statePackReleases, stateRules, stateRuleVersions, steps } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { planCopy } from "@/lib/copy/plan";
import { generationEvidence } from "@/lib/plans/evidence";
import { hash } from "@/lib/plans/proposals";
import { usePlanHome as activatePlanHome } from "@/lib/plans/intake";
import { readPlanScreen, readPlanStepDetail } from "@/lib/plans/screen";
import { createStep, updateStep } from "@/lib/steps/commands";
import { updateHome } from "@/lib/homes/commands";
import { closeDeal, createDeal } from "@/lib/deals/commands";
import { ruleContentHash, statePackSchema, type Rule, type StatePack } from "@/lib/state-rules/model";
import { commandFixture } from "../deals/command-fixtures";
import { basePack, rule } from "../fixtures/state-packs/builders";
import { publicPack } from "../state-rules/storage-fixtures";
import { resetApp } from "../helpers/db";

function agreementPack(authorityKind: Rule["authorityKind"] = "regulation", effectiveFrom: string | null = "2020-01-01", state = "PA"): StatePack {
  const raw = basePack(state);
  const evidence = publicPack();
  return statePackSchema.parse({ ...raw, fixtureOnly: false, sources: evidence.sources,
    rules: [rule(`${state}.synthetic.agreement`, { kind: "task", label: `${state} synthetic agreement discussion`, requiredDocumentCode: null }, {
      statement: `${state} synthetic fixture explanation, not guidance or a real state-law claim.`,
      phase: "pre_offer", topic: "buyer_agreement", authorityKind, effectiveFrom, lastVerifiedAt: null, citations: evidence.rules[0].citations,
    })],
  });
}
async function fixture(pack = agreementPack()) {
  const f = await commandFixture();
  vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
  vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id);
  vi.stubEnv("RULES_ADMIN_EMAIL", "buyer@example.com");
  let packs = [pack], checked = true;
  vi.spyOn(generationEvidence, "load").mockImplementation(async (_tx, state) => {
    const selected = packs.filter(value => value.state === state);
    return { packs: selected, checks: checked ? selected.flatMap(value => value.rules.map(item => ({ ruleId: item.ruleId, version: item.version, contentHash: ruleContentHash(item), result: "pass" as const }))) : [] };
  });
  const lookup = { ...newLookup(Date.now()), status: "partial" as const, resolvedAt: new Date().toISOString() };
  await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: pack.state, stateFips: "42", countyFips: "42101", countyName: "Synthetic county", jurisdictionLookup: lookup }).where(eq(homes.id, f.home.id));
  expect(await activatePlanHome(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), homeId: f.home.id, addressKey: addressKey(f.home) })).toMatchObject({ ok: true });
  const [plan] = await f.db.select().from(plans).where(eq(plans.searchId, f.search.id));
  const origins = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.planId, plan.id));
  const national = origins.find(origin => origin.originKind === "national" && origin.semanticKey === "buyer_agreement")!;
  const stateTask = origins.find(origin => origin.originKind === "rule" && origin.semanticKey === pack.rules[0].ruleId)!;
  expect(national).toBeDefined(); expect(stateTask).toBeDefined();
  return { ...f, plan, national, stateTask, pack, lookup,
    setPacks: (next: StatePack[]) => { packs = next; }, setChecked: (value: boolean) => { checked = value; },
  };
}
async function snapshot(f: Awaited<ReturnType<typeof fixture>>) {
  return Promise.all([f.db.select().from(plans), f.db.select().from(steps), f.db.select().from(planStepOrigins), f.db.select().from(planEvents), f.db.select().from(participants), f.db.select().from(memberships)]);
}

describe("docs/specs/plan.md — RLT-47 buyer agreement authority and read models", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([
    ["law", "2020-01-01", true],
    ["regulation", "2020-01-01", true],
    ["public_form", "2020-01-01", true],
    ["custom", "2020-01-01", false],
    ["explanation", "2020-01-01", false],
    ["law", null, false],
  ] as const)("keeps Plan eligibility unchanged for %s with start %s while qualifying the state-rule gap", async (authority, start, onFile) => {
    const f = await fixture(agreementPack(authority, start)), before = await snapshot(f);
    const screen = await readPlanScreen(f.people.buyer, f.search.id);
    if (!screen.ok || screen.mode !== "stored") throw new Error("Expected stored Plan");
    expect(screen.groups.open.find(row => row.id === f.stateTask.stepId)?.source).toMatchObject({ pin: { ruleId: f.pack.rules[0].ruleId, ruleVersion: "1" }, checkStatus: "pass", verifiedAt: null });
    expect(screen.buyerAgreement).toMatchObject({ stateRuleOnFile: onFile, stateTasks: [{ title: f.pack.rules[0].effect.kind === "task" ? f.pack.rules[0].effect.label : "", fullText: f.pack.rules[0].statement,
      source: { pin: { ruleId: f.pack.rules[0].ruleId, ruleVersion: "1" }, authorityKind: authority, effectiveOn: start, verifiedAt: null, checkStatus: "pass" } }] });
    expect(screen.groups.open.find(row => row.id === f.national.stepId)?.guide).toBe("buyer_agreement");
    expect(screen.groups.open.find(row => row.id === f.stateTask.stepId)?.guide).toBe("buyer_agreement");
    const detail = await readPlanStepDetail(f.people.partner, f.search.id, f.national.stepId);
    expect(detail).toMatchObject({ ok: true, buyerAgreement: screen.buyerAgreement });
    if (authority === "regulation") {
      const html = renderToStaticMarkup(createElement(RuleSource, { value: screen.buyerAgreement.stateTasks[0].source }));
      expect(html).toMatch(new RegExp(`${planCopy.lastVerified}</dt><dd[^>]*>Not on file</dd>`));
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it("uses current check evidence without manufacturing a passing result or promoting a warned historical pin", async () => {
    const f = await fixture();
    f.setChecked(false);
    f.setPacks([{ ...f.pack, rules: f.pack.rules.map(item => ({ ...item, status: "needs-re-check" })) }]);
    const screen = await readPlanScreen(f.people.buyer, f.search.id);
    expect(screen).toMatchObject({ ok: true, buyerAgreement: { stateRuleOnFile: false, stateTasks: [] } });
    const detail = await readPlanStepDetail(f.people.buyer, f.search.id, f.stateTask.stepId);
    expect(detail).toMatchObject({ ok: true, row: { guide: "buyer_agreement", source: { status: "needs-re-check", checkStatus: null } }, buyerAgreement: { stateRuleOnFile: false, stateTasks: [] } });
  });

  it("never promotes a fixture-only pack even when the server fixture supplies a passing check", async () => {
    const f = await fixture();
    f.setPacks([statePackSchema.parse({ ...f.pack, fixtureOnly: true })]);
    const preview = await readPlanScreen(f.people.agent, f.search.id);
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    expect(preview.preview.steps.some(row => row.source.pin?.ruleId === f.pack.rules[0].ruleId)).toBe(false);
    expect(preview.buyerAgreement).toEqual({ stateRuleOnFile: false, stateTasks: [] });
  });

  it("identifies the national template by its origin rather than edited wording or a look-alike manual source", async () => {
    const f = await fixture();
    expect(await updateStep(f.people.buyer, f.search.id, f.national.stepId, { title: "Household discussion" })).toMatchObject({ ok: true });
    const manual = await createStep(f.people.buyer, f.search.id, { title: "Review the buyer agreement and agent pay", reason: "Household note", domain: "general", ownerRole: "buyer", sourceKind: "manual", sourceUrl: "https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements", sourceQuote: "Compensation is negotiable." });
    if (!manual.ok) throw new Error(manual.code);
    expect(await readPlanStepDetail(f.people.buyer, f.search.id, f.national.stepId)).toMatchObject({ ok: true, row: { guide: "buyer_agreement" }, buyerAgreement: { stateRuleOnFile: true } });
    expect(await readPlanStepDetail(f.people.buyer, f.search.id, manual.stepId)).toMatchObject({ ok: true, row: { guide: null }, buyerAgreement: null });
  });

  it("keeps agents on identity-free previews and rejects family, removed actors and fenced searches before panel data", async () => {
    const f = await fixture(), before = await snapshot(f);
    const preview = await readPlanScreen(f.people.agent, f.search.id);
    if (!preview.ok || preview.mode !== "preview") throw new Error("Expected preview");
    expect(preview.buyerAgreement).toMatchObject({ stateRuleOnFile: true, stateTasks: [{ source: { authorityKind: "regulation", verifiedAt: null } }] });
    expect(preview.preview.steps.find(row => row.source.pin?.ruleId === f.pack.rules[0].ruleId)?.guide).toBe("buyer_agreement");
    expect(preview.preview.steps.find(row => row.title === "Review the buyer agreement and agent pay")?.guide).toBe("buyer_agreement");
    expect(JSON.stringify(preview)).not.toMatch(/stepId|semanticKey|inputHash|recordedByUserId|inputReferences|"inputs"|"history"|"completion"/);
    expect(JSON.stringify(preview)).not.toContain(f.national.stepId); expect(JSON.stringify(preview)).not.toContain(f.stateTask.stepId);
    expect(await readPlanStepDetail(f.people.agent, f.search.id, f.stateTask.stepId)).toEqual({ ok: false, code: "not_found" });
    expect(await readPlanScreen(f.people.family, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await snapshot(f)).toEqual(before);
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    expect(await readPlanScreen(f.people.partner, f.search.id)).toEqual({ ok: false, code: "not_found" });
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
    expect(await readPlanScreen(f.people.buyer, f.search.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("uses a historical state row's context and shows a gap after its address clears instead of borrowing the active state's authority", async () => {
    const f = await fixture(), md = agreementPack("law", "2020-01-01", "MD");
    const [release] = await f.db.insert(statePackReleases).values({ state: f.pack.state, release: f.pack.release, schemaVersion: 1, fixtureOnly: false, pack: f.pack, contentHash: hash(f.pack) }).returning();
    await f.db.transaction(async tx => {
      await tx.insert(stateRules).values({ ruleId: f.pack.rules[0].ruleId, effectiveAt: f.pack.rules[0].effectiveAt });
      await tx.insert(stateRuleVersions).values({ ruleId: f.pack.rules[0].ruleId, version: f.pack.rules[0].version, envelope: f.pack.rules[0], contentHash: ruleContentHash(f.pack.rules[0]), packId: release.id, origin: "import" });
    });
    f.setPacks([f.pack, md]);
    const [b] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.invalid/home-b", canonicalUrl: "https://example.invalid/home-b", savedByUserId: f.people.buyer, addressLine: "2 Synthetic Road", city: "Synthetic town", state: "MD", zip: "20850" }).returning();
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(b), jurisdictionState: "MD", stateFips: "24", countyFips: "24031", countyName: "Synthetic county", jurisdictionLookup: f.lookup }).where(eq(homes.id, b.id));
    expect(await activatePlanHome(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), homeId: b.id, addressKey: addressKey(b) })).toMatchObject({ ok: true });
    let historical = await readPlanStepDetail(f.people.buyer, f.search.id, f.stateTask.stepId);
    expect(historical).toMatchObject({ ok: true, row: { guide: "buyer_agreement", readOnlyReason: "inactive_context" }, buyerAgreement: { stateRuleOnFile: true, stateTasks: [{ source: { pin: { ruleId: f.pack.rules[0].ruleId } } }] } });
    expect(await readPlanStepDetail(f.people.buyer, f.search.id, f.national.stepId)).toMatchObject({ ok: true, buyerAgreement: { stateTasks: [{ source: { pin: { ruleId: md.rules[0].ruleId } } }] } });
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { addressLine: "Changed address without a new lookup" })).toMatchObject({ ok: true });
    historical = await readPlanStepDetail(f.people.buyer, f.search.id, f.stateTask.stepId);
    expect(historical).toMatchObject({ ok: true, row: { guide: "buyer_agreement" }, buyerAgreement: { stateRuleOnFile: false, stateTasks: [] } });
  });

  it.each(["current", "cleared", "changed", "missing"] as const)("keeps a no-origin Deal guide scoped to its own home when that home is %s", async homeState => {
    const f = await fixture(), md = agreementPack("law", "2020-01-01", "MD"), pinned = f.pack.rules[0];
    await f.db.insert(statePackReleases).values({ state: f.pack.state, release: f.pack.release, schemaVersion: 1, fixtureOnly: false, pack: f.pack, contentHash: hash(f.pack) }).onConflictDoNothing();
    const [release] = await f.db.select().from(statePackReleases).where(and(eq(statePackReleases.state, f.pack.state), eq(statePackReleases.release, f.pack.release)));
    expect(release.contentHash).toBe(hash(f.pack));
    await f.db.transaction(async tx => {
      await tx.insert(stateRules).values({ ruleId: pinned.ruleId, effectiveAt: pinned.effectiveAt }).onConflictDoNothing();
      await tx.insert(stateRuleVersions).values({ ruleId: pinned.ruleId, version: pinned.version, envelope: pinned, contentHash: ruleContentHash(pinned), packId: release.id, origin: "import" }).onConflictDoNothing();
    });
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const manual = await createStep(f.people.buyer, f.search.id, { dealId: deal.dealId, title: "Historical Deal agreement discussion", reason: "Synthetic sourced work", domain: "general", ownerRole: "buyer", sourceKind: "state_rule", sourceRuleKey: pinned.ruleId, sourceRuleVersion: String(pinned.version), sourceUrl: f.pack.sources[0].url, sourceQuote: pinned.citations[0].quote });
    if (!manual.ok) throw new Error(manual.code);
    expect(await closeDeal(f.people.buyer, f.search.id, deal.dealId, "2026-11-02")).toMatchObject({ ok: true });
    f.setPacks([f.pack, md]);
    const [b] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.invalid/deal-home-b", canonicalUrl: "https://example.invalid/deal-home-b", savedByUserId: f.people.buyer, addressLine: "2 Synthetic Road", city: "Synthetic town", state: "MD", zip: "20850" }).returning();
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(b), jurisdictionState: "MD", stateFips: "24", countyFips: "24031", countyName: "Synthetic county", jurisdictionLookup: f.lookup }).where(eq(homes.id, b.id));
    expect(await activatePlanHome(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), homeId: b.id, addressKey: addressKey(b) })).toMatchObject({ ok: true });
    if (homeState === "cleared" || homeState === "changed") {
      expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { addressLine: "Changed Deal address" })).toMatchObject({ ok: true });
      const [changed] = await f.db.select().from(homes).where(eq(homes.id, f.home.id));
      expect(changed.jurisdictionState).toBeNull();
      if (homeState === "changed") await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(changed), jurisdictionState: "MD", stateFips: "24", countyFips: "24031", countyName: "Synthetic county", jurisdictionLookup: f.lookup }).where(eq(homes.id, changed.id));
    }
    if (homeState === "missing") await f.db.update(deals).set({ homeId: null }).where(eq(deals.id, deal.dealId));
    const before = await snapshot(f), detail = await readPlanStepDetail(f.people.buyer, f.search.id, manual.stepId);
    expect(detail).toMatchObject({ ok: true, row: { origin: null, guide: "buyer_agreement", dealId: deal.dealId, date: { kind: "none" }, orderingGroup: 5 },
      context: homeState === "missing" ? null : { id: f.home.id, address: homeState === "current" ? f.home.addressLine : "Changed Deal address" },
      activeHome: { id: b.id, address: b.addressLine } });
    if (!detail.ok) throw new Error("Expected Deal detail");
    expect(detail.buyerAgreement).toMatchObject(homeState === "current"
      ? { stateRuleOnFile: true, stateTasks: [{ source: { pin: { ruleId: pinned.ruleId } } }] }
      : { stateRuleOnFile: false, stateTasks: [] });
    expect(detail.buyerAgreement?.stateTasks.some(task => task.source.pin?.ruleId === md.rules[0].ruleId)).toBe(false);
    expect(await readPlanStepDetail(f.people.buyer, f.search.id, f.national.stepId)).toMatchObject({ ok: true, buyerAgreement: { stateRuleOnFile: true, stateTasks: [{ source: { pin: { ruleId: md.rules[0].ruleId } } }] } });
    expect(await snapshot(f)).toEqual(before);
  });
});
