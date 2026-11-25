import { eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import { homes, plans, steps } from "@/lib/db/schema";
import { addressKey, newLookup } from "@/lib/jurisdictions/model";
import { generationEvidence } from "@/lib/plans/generation";
import { usePlanHome as activatePlanHome } from "@/lib/plans/intake";
import { ruleContentHash, statePackSchema, type StatePack } from "@/lib/state-rules/model";
import { commandFixture } from "../deals/command-fixtures";
import { basePack, period, rule } from "../fixtures/state-packs/builders";
import { publicPack } from "../state-rules/storage-fixtures";

export const mutation = () => ({ mutationId: crypto.randomUUID() });
export function reviewPack() {
  const evidence = publicPack();
  const citations = evidence.rules[0].citations;
  return statePackSchema.parse({
    ...basePack(), fixtureOnly: false, sources: evidence.sources,
    facts: [{ key: "events.contractEffective", type: "event", label: "Planning anchor", countsFromKey: "contract_effective", askRole: "agent" }],
    countyTimeZones: [{ countyFips: "42101", zones: ["America/New_York"], citations }],
    rules: [rule("PA.plan.review", period(), { citations, phase: "pre_offer", topic: "periods" })],
  });
}

// Only the server evidence boundary is substituted. All access, generation,
// commands, locks, and persistence use the real local database implementation.
export async function changesFixture() {
  const f = await commandFixture();
  vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
  vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id);
  vi.stubEnv("RULES_ADMIN_EMAIL", "buyer@example.com");
  let current = reviewPack();
  vi.spyOn(generationEvidence, "load").mockImplementation(async () => ({
    packs: [current], checks: current.rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" as const })),
  }));
  const [home] = await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia",
    jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() },
  }).where(eq(homes.id, f.home.id)).returning();
  expect(await activatePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
  const [plan] = await f.db.select().from(plans).where(eq(plans.searchId, f.search.id));
  const step = (await f.db.select().from(steps).where(eq(steps.planId, plan.id))).find(row => row.sourceRuleKey === "PA.plan.review")!;
  expect(step).toBeDefined();
  return { ...f, home, plan, step, pack: () => current, setPack: (next: StatePack) => { current = next; } };
}
