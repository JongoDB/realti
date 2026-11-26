import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { importStatePack, readImportedPacks, readImportedRuleChecks, readImportedRuleState } from "../../lib/state-rules/packs";
import { loadGenerationEvidence } from "../../lib/plans/evidence";
import { ruleContentHash, type StatePack } from "../../lib/state-rules/model";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { actorId, historicalDatabase, publicPack, resetStorage } from "./storage-fixtures";

let db: PGlite;
beforeEach(async () => { db = await resetStorage(); });
afterEach(async () => { await db?.close(); });

const apply = (pack: StatePack) => importStatePack(pack, {
  apply: true, databaseUrl: "postgresql://localhost/isolated-batching-test", importedBy: actorId, connect: async () => db,
});
async function fixture() {
  const pack = publicPack();
  pack.rules.push({ ...structuredClone(pack.rules[0]), ruleId: "TX.forms.second", statement: "Ask your agent about the public form." });
  await apply(pack);
  await apply({ ...structuredClone(pack), release: pack.release + 1 });
  await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 minute',next_due_at=now()+interval '1 day'");
  await db.query(`INSERT INTO rule_source_observations (source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision)
    VALUES ($1,$2,now()-interval '1 minute',now()-interval '1 minute','success','allowed')`, [pack.sources[0].sourceId, pack.sources[0].snapshots[0].hash]);
  for (const rule of pack.rules) {
    const evidence = await evidenceForRule(db, rule, pack);
    if (!evidence.ok) throw new Error(evidence.code);
    await db.query(`INSERT INTO rule_checks (rule_id,version,stage,content_hash,evidence_hash,result,findings)
      VALUES ($1,1,'check',$2,$3,'pass','[]')`, [rule.ruleId, ruleContentHash(rule), evidence.evidenceHash]);
  }
  return pack;
}
function counted() {
  const statements: { statement: string; params?: unknown[] }[] = [];
  const connection: RulesConnection = {
    async query<T>(statement: string, params?: unknown[]) {
      statements.push({ statement, params });
      return db.query<T>(statement, params);
    },
  };
  return {
    connection, statements,
    releaseReads: () => statements.filter(q => /FROM state_pack_releases/.test(q.statement)),
    checkReads: () => statements.filter(q => /SELECT id,result,evidence_hash,content_hash,findings,checked_at FROM rule_checks/.test(q.statement)),
  };
}

describe("docs/specs/state-rules.md: batch immutable rule checks and their read fences", () => {
  it("validates each immutable version once and reads releases once even across repeated releases", async () => {
    const pack = await fixture();
    const counter = counted();
    const checks = await readImportedRuleChecks(counter.connection);
    expect(checks.map(check => check.ruleId).sort()).toEqual(pack.rules.map(rule => rule.ruleId).sort());
    expect(counter.releaseReads()).toHaveLength(1);
    expect(counter.checkReads()).toHaveLength(2);
    expect(new Set(counter.checkReads().map(q => `${q.params?.[0]}:${q.params?.[1]}`)).size).toBe(2);
  });

  it("loads guidance packs and checks together in the generation transaction", async () => {
    await fixture();
    const statements: string[] = [];
    const database = drizzle(db, { logger: { logQuery(statement) { statements.push(statement); } } });
    const state = await database.transaction(tx => loadGenerationEvidence(tx as unknown as Parameters<typeof loadGenerationEvidence>[0], "TX"));
    expect(state.packs).toHaveLength(2);
    expect(state.checks).toHaveLength(2);
    expect(statements.filter(statement => /FROM state_pack_releases/.test(statement))).toHaveLength(1);
    expect(statements.filter(statement => /SELECT id,result,evidence_hash,content_hash,findings,checked_at FROM rule_checks/.test(statement))).toHaveLength(2);
    expect(statements.filter(statement => /FROM rule_status_events WHERE next_status='needs-re-check'/.test(statement))).toHaveLength(1);
  });

  it("builds a fresh status fence for each read instead of reusing an earlier passing check", async () => {
    const pack = await fixture();
    expect((await readImportedRuleState(db)).checks).toHaveLength(2);
    const target = pack.rules[0];
    // Model a needs-re-check followed by a stale restore projection. The read
    // must still enforce the event fence rather than trust the projected badge.
    await db.query(`INSERT INTO rule_status_events
      (rule_id,version,previous_status,next_status,actor_kind,attribution,reason,revision,created_at)
      SELECT $1,1,'AI-drafted','needs-re-check','owner','not_recorded','Review newer evidence',2,checked_at+interval '1 millisecond'
      FROM rule_checks WHERE rule_id=$1 AND version=1 LIMIT 1`, [target.ruleId]);
    const counter = counted();
    const state = await readImportedRuleState(counter.connection);
    expect(state.checks.map(check => check.ruleId)).toEqual([pack.rules[1].ruleId]);
    expect(state.packs.every(release => release.rules[0].status === "needs-re-check")).toBe(true);
    expect(counter.releaseReads()).toHaveLength(1);
    expect(counter.checkReads()).toHaveLength(2);
    expect(counter.statements.filter(q => /FROM rule_status_events WHERE next_status='needs-re-check'/.test(q.statement))).toHaveLength(1);
  });

  it("lets optional file snapshots narrow checks but never supply check authority", async () => {
    const pack = await fixture();
    const subset = structuredClone(pack);
    subset.rules = [subset.rules[0]];
    expect((await readImportedRuleChecks(db, [subset])).map(check => check.ruleId)).toEqual([subset.rules[0].ruleId]);
    subset.rules[0].statement = "A file cannot invent checked wording.";
    expect(await readImportedRuleChecks(db, [subset])).toEqual([]);
    subset.rules[0] = { ...pack.rules[0], status: "retired" };
    expect(await readImportedRuleChecks(db, [subset])).toEqual([]);
    subset.rules[0] = { ...pack.rules[0], status: "Confirmed" };
    await db.query("UPDATE rule_status_projection SET status='needs-re-check' WHERE rule_id=$1", [pack.rules[0].ruleId]);
    expect(await readImportedRuleChecks(db, [subset])).toEqual([]);
    expect(await readImportedRuleChecks(db, [])).toEqual([]);
  });

  it("keeps pack and check wrappers compatible before review tables exist", async () => {
    await db.close();
    db = await historicalDatabase("0023_solid_bullseye.sql");
    await db.query(`INSERT INTO public."user" (id,email,email_verified,created_at,updated_at)
      VALUES ($1,'owner@example.invalid',true,now(),now())`, [actorId]);
    await apply(publicPack());
    const counter = counted();
    expect(await readImportedRuleState(counter.connection)).toMatchObject({ packs: [{ rules: [{ status: "AI-drafted" }] }], checks: [] });
    expect(counter.releaseReads()).toHaveLength(1);
    expect(counter.statements.some(q => /FROM rule_(checks|status_events|status_projection|review_items)\b/.test(q.statement))).toBe(false);
    expect(await readImportedRuleChecks(db)).toEqual([]);
    expect(await readImportedPacks(db)).toHaveLength(1);
  });
});
