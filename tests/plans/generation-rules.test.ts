import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { homes, memberships, planEvents, planStepOrigins, searches, steps } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { ruleContentHash, statePackSchema } from "@/lib/state-rules/model";
import { generatePlan, generationEvidence } from "@/lib/plans/generation";
import { usePlanHome } from "@/lib/plans/intake";
import { transitionStep } from "@/lib/steps/commands";
import { basePack, rule } from "../fixtures/state-packs/builders";
import { publicPack } from "../state-rules/storage-fixtures";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

const mutation = () => ({ mutationId: crypto.randomUUID() });
function pack() {
  const evidence = publicPack();
  const raw = basePack();
  return statePackSchema.parse({ ...raw, fixtureOnly: false, sources: evidence.sources, rules: [rule("PA.review", { kind: "task", label: "Review the sourced work", requiredDocumentCode: null }, { citations: evidence.rules[0].citations, phase: "pre_offer", topic: "disclosure" })] });
}
async function resolved(db: Awaited<ReturnType<typeof commandFixture>>["db"], home: typeof homes.$inferSelect) {
  return (await db.update(homes).set({ jurisdictionAddressKey: addressKey(home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, home.id)).returning())[0];
}

describe("docs/specs/plan.md — imported rule Steps in the database", () => {
  beforeEach(async () => { await resetApp(); vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true"); vi.stubEnv("RULES_ADMIN_EMAIL", " BUYER@Example.COM "); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("A → B → A reuses pinned rule Steps and completion, and holds an explicit successor", async () => {
    const f = await commandFixture();
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id);
    let current = pack();
    vi.spyOn(generationEvidence, "load").mockImplementation(async () => ({ packs: [current], checks: checkedRules(current) }));
    const [rawB] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/b", canonicalUrl: "https://example.com/b", savedByUserId: f.people.buyer, addressLine: "2 Main St" }).returning();
    const a = await resolved(f.db, f.home), b = await resolved(f.db, rawB);
    const use = (home: typeof a) => usePlanHome(f.people.partner, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) });
    expect(await use(a)).toMatchObject({ ok: true });
    const original = (await f.db.select().from(steps)).find(row => row.sourceRuleKey === "PA.review");
    expect(original).toBeDefined();
    const generated = (await f.db.select().from(planEvents)).find(row => row.event === "plan.steps_generated")!;
    const created = await f.db.select().from(steps);
    expect(generated.payload.versions).toEqual(generated.payload.stepIds!.map(id => {
      const step = created.find(row => row.id === id)!;
      return step.sourceKind === "state_rule" ? Number(step.sourceRuleVersion) : null;
    }));
    await transitionStep(f.people.partner, f.search.id, original!.id, "complete");
    const [completed] = await f.db.select().from(steps).where(eq(steps.id, original!.id));
    await use(b);
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === "PA.review")).toHaveLength(2);
    const ids = (await f.db.select().from(steps)).map(row => row.id).sort();
    await use(a);
    expect((await f.db.select().from(steps)).map(row => row.id).sort()).toEqual(ids);
    expect((await f.db.select().from(steps).where(eq(steps.id, original!.id)))[0]).toEqual(completed);
    const successor = { ...current.rules[0], ruleId: "PA.successor", replacesRuleIds: ["PA.review"], effect: { kind: "task" as const, label: "Review replacement work", requiredDocumentCode: null } };
    current = { ...current, rules: [...current.rules, successor] };
    expect(await generatePlan(f.people.buyer, f.search.id, mutation())).toMatchObject({ ok: true });
    expect((await f.db.select().from(steps)).some(row => row.sourceRuleKey === "PA.successor")).toBe(false);
    expect((await f.db.select().from(planStepOrigins)).filter(row => row.originKind === "rule")).toHaveLength(2);
  });
  it("private use enables checked guidance only for the configured admin-owned search", async () => {
    const f = await commandFixture();
    vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id);
    const current = pack();
    vi.spyOn(generationEvidence, "load").mockResolvedValue({ packs: [current], checks: checkedRules(current) });
    const a = await resolved(f.db, f.home);
    await usePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: a.id, addressKey: addressKey(a) });
    expect((await f.db.select().from(steps)).filter(row => row.sourceRuleKey === "PA.review")).toHaveLength(1);
    const [other] = await f.db.insert(searches).values({ ownerUserId: f.people.other, name: "Other household" }).returning();
    await f.db.insert(memberships).values({ searchId: other.id, userId: f.people.other, role: "buyer" });
    const [raw] = await f.db.insert(homes).values({ searchId: other.id, source: "other", sourceUrl: "https://example.com/other", canonicalUrl: "https://example.com/other", savedByUserId: f.people.other, addressLine: "Other home" }).returning();
    const otherHome = await resolved(f.db, raw);
    await usePlanHome(f.people.other, other.id, { ...mutation(), homeId: otherHome.id, addressKey: addressKey(otherHome) });
    const own = await f.db.select().from(steps);
    expect(own.filter(row => row.sourceRuleKey === "PA.review")).toHaveLength(1);
  });
});

// Explicit independent-check evidence for the test seam; files cannot grant it.
const checkedRules = (current: ReturnType<typeof pack>) => current.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
