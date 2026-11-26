import { eq, sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import { homes, plans, steps } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { confirmStepDate, readStepDateProposal } from "../../lib/plans/dates";
import { saveIntake, usePlanHome as activatePlanHome } from "../../lib/plans/intake";
import { readPlanStepDetail } from "../../lib/plans/screen";
import { importStatePack } from "../../lib/state-rules/packs";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import txFixture from "../fixtures/state-packs/TX/1.json";
import { basePack, period, rule } from "../fixtures/state-packs/builders";
import { apiFixture } from "./fixtures";

// Real SQL adapter to the application's injected PGlite database. Every query,
// importer constraint and evidence hash gate executes; no loader is replaced.
function rulesConnection(db: Awaited<ReturnType<typeof apiFixture>>["db"]): RulesConnection {
  return { async query<T>(statement: string, params: unknown[] = []) {
    const parts = statement.split(/(\$\d+)/).map(part => /^\$\d+$/.test(part) ? sql.param(params[Number(part.slice(1)) - 1]) : sql.raw(part));
    return { rows: (await db.execute(sql.join(parts, sql.raw("")))).rows as T[] };
  } };
}

// Uses the existing PG Plan-race fixture's public citation subset and synthetic
// local arithmetic, with the real importer/check/private-owner gates. This is
// isolated test data, not published guidance. Callers unstub envs after each test.
export async function planDatedFixture() {
  const f = await apiFixture();
  vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
  vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.searchId);
  vi.stubEnv("RULES_ADMIN_EMAIL", "buyer@example.com");
  const db = rulesConnection(f.db);
  const release = Number((await db.query<{ n: number }>("select coalesce(max(release),0)+1 as n from state_pack_releases where state='PA'")).rows[0].n);
  const publicRule = txFixture.rules.find(row => row.effectiveFrom === "2026-01-01");
  if (!publicRule) throw new Error("fixture_public_rule_missing");
  const sourceIds = new Set(publicRule.citations.map(citation => citation.sourceId));
  const ruleId = `PA.api.passive.${crypto.randomUUID()}`;
  const pack = statePackSchema.parse({ ...basePack(), fixtureOnly: false, release,
    sources: txFixture.sources.filter(source => sourceIds.has(source.sourceId)),
    facts: [{ key: "events.contractEffective", type: "event", label: "Planning anchor", countsFromKey: "contract_effective", askRole: "agent" }],
    countyTimeZones: [{ countyFips: "42101", zones: ["America/New_York"], citations: publicRule.citations }],
    rules: [rule(ruleId, period(), { citations: publicRule.citations, effectiveFrom: publicRule.effectiveFrom, phase: "pre_offer", topic: "periods" })],
  });
  await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/realti_ci_hardening", importedBy: f.actors.buyer.userId, connect: async () => db });
  for (const source of pack.sources) {
    await db.query("update rule_sources set health='healthy',last_success_at=clock_timestamp(),next_due_at=clock_timestamp()+interval '30 days' where source_id=$1", [source.sourceId]);
    await db.query("insert into rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) values($1,$2,clock_timestamp(),clock_timestamp(),'success','allowed')", [source.sourceId, source.snapshots[0].hash]);
  }
  const evidence = await evidenceForRule(db, pack.rules[0], pack);
  if (!evidence.ok) throw new Error(evidence.code);
  await db.query("insert into rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,findings) values($1,1,'check',$2,$3,'pass','[]')", [ruleId, ruleContentHash(pack.rules[0]), evidence.evidenceHash]);
  const [originalHome] = await f.db.select().from(homes).where(eq(homes.id, f.homeId));
  const [home] = await f.db.update(homes).set({ addressLine: "1 Main St", city: "Philadelphia", state: "PA", zip: "19107" }).where(eq(homes.id, f.homeId)).returning();
  await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia",
    jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() },
  }).where(eq(homes.id, home.id));
  expect(originalHome).toBeDefined();
  expect(await activatePlanHome(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
  async function anchor(on: string) {
    return saveIntake(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID(), homeId: home.id, addressKey: addressKey(home),
      answers: { "events.contractEffective": { on, at: null, zone: null } } });
  }
  expect(await anchor("2026-11-02")).toMatchObject({ ok: true });
  const [generated] = await f.db.select().from(steps).where(eq(steps.sourceRuleKey, ruleId));
  expect(generated, "real imported evidence produces a Plan-level period Step").toBeDefined();
  const proposal = await readStepDateProposal(f.actors.buyer.userId, f.searchId, generated.id);
  expect(proposal).toMatchObject({ ok: true, eligible: true, proposal: { on: "2026-11-07" } });
  if (!proposal.ok || !proposal.expectedProposalHash) throw new Error("fixture_date_consent_missing");
  expect(await confirmStepDate(f.actors.buyer.userId, f.searchId, generated.id, { mutationId: crypto.randomUUID(),
    expectedVersion: proposal.expectedVersion, expectedProposalHash: proposal.expectedProposalHash })).toMatchObject({ ok: true });
  const detail = await readPlanStepDetail(f.actors.buyer.userId, f.searchId, generated.id);
  if (!detail.ok) throw new Error(detail.code);
  expect(detail.row).toMatchObject({ dealId: null, dueOn: "2026-11-07", date: { kind: "confirmed" } });
  const [plan] = await f.db.select().from(plans).where(eq(plans.searchId, f.searchId));
  return { ...f, home, planId: plan.id, stepId: generated.id, ruleId, expectedVersion: detail.completion.version,
    expectedProposalHash: proposal.expectedProposalHash, anchor };
}
