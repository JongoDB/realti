import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addressKey, currentJurisdictions, newLookup } from "../../lib/jurisdictions/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { ruleContentHash } from "../../lib/state-rules/model";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

const now = new Date("2026-11-26T12:00:00Z");
let db: PGlite;
beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); db = await resetStorage(); });
afterEach(async () => { await db?.close(); vi.useRealTimers(); });
const read = async (connection: RulesConnection = db) => (await import("../../scripts/state-rules/coverage-repository")).readCoverageSnapshot(connection, now);

async function search(fenced = false) {
  return (await db.query<{ id: string }>(`INSERT INTO searches(owner_user_id,name,deletion_request_id)
    VALUES ($1,'Private search',$2) RETURNING id`, [actorId, fenced ? crypto.randomUUID() : null])).rows[0].id;
}
async function home(searchId: string, status: string | null = "active") {
  const id = crypto.randomUUID();
  const address = { addressLine: "991 Private Street", city: "Private city", state: "PA", zip: "15000" };
  const lookup = { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() };
  await db.query(`INSERT INTO homes(id,search_id,source,source_url,canonical_url,address_line,city,state,zip,status,saved_by_user_id,
    jurisdiction_state,state_fips,jurisdiction_address_key,jurisdiction_lookup)
    VALUES ($1,$2,'other',$3,$3,$4,$5,$6,$7,$8,$9,'PA','42',$10,$11)`,
  [id, searchId, `https://example.invalid/${id}`, address.addressLine, address.city, address.state, address.zip, status, actorId, addressKey(address), JSON.stringify(lookup)]);
  return id;
}
async function deal(searchId: string, homeId: string | null, status = "under_contract") {
  const plan = (await db.query<{ id: string }>("INSERT INTO plans(search_id) VALUES ($1) ON CONFLICT(search_id) DO UPDATE SET search_id=excluded.search_id RETURNING id", [searchId])).rows[0].id;
  return (await db.query<{ id: string }>(`INSERT INTO deals(plan_id,home_id,home_snapshot,status,effective_on,closed_on)
    VALUES ($1,$2,$3,$4,'2026-11-01',$5) RETURNING id`,
  [plan, homeId, JSON.stringify({ addressLine: "999 Snapshot Must Not Be Recovered", city: null, state: "PA", zip: null }), status, status === "closed" ? "2026-11-20" : null])).rows[0].id;
}
async function imported() {
  const pack = publicPack();
  pack.rules.push({ ...structuredClone(pack.rules[0]), ruleId: "TX.forms.second" });
  for (const release of [1, 2]) await importStatePack({ ...pack, release }, {
    apply: true, databaseUrl: "postgresql://localhost/isolated-coverage-test", importedBy: actorId, connect: async () => db,
  });
  await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2", ["2026-11-25T12:00:00Z", "2026-11-27T12:00:00Z"]);
  await db.query(`INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision)
    VALUES ($1,$2,$3,$3,'success','allowed')`, [pack.sources[0].sourceId, pack.sources[0].snapshots[0].hash, "2026-11-25T12:00:00Z"]);
  return pack;
}

describe("RLT-42 / state-pa.md: owner-run repeatable read-only inventory", () => {
  it("reads every saved-home status and active Deals through Plans while excluding deletion-fenced searches", async () => {
    const visible = await search(), fenced = await search(true);
    const ids = [];
    for (const status of ["active", "pending", "contingent", "sold", "off_market", "unsure", null]) ids.push(await home(visible, status));
    await home(fenced);
    await deal(visible, ids[3], "closed");
    const gone = await home(visible);
    const active = await deal(visible, gone);
    await db.query("DELETE FROM homes WHERE id=$1", [gone]);
    await deal(fenced, null);
    const result = await read();
    expect(result.homes.map(row => row.id).sort()).toEqual(ids.sort());
    expect(result.deals).toEqual([{ id: active, searchId: visible, homeId: null, status: "under_contract" }]);
    expect(currentJurisdictions(result.homes[0]).jurisdictionState).toBe("PA");
    expect(result.homes.every(row => !("sourceUrl" in row) && !("savedByUserId" in row))).toBe(true);
    expect(JSON.stringify(result)).not.toContain("999 Snapshot Must Not Be Recovered");
  });

  it("holds inventory, packs and evidence in one repeatable-read READ ONLY transaction with bounded waits", async () => {
    const statements: string[] = [];
    let verified = false;
    const connection: RulesConnection = { async query<T>(statement: string, params?: unknown[]) {
      statements.push(statement);
      if (!verified && /FROM homes/.test(statement)) {
        const settings = await db.query<{ read_only: string; isolation: string; lock_wait: string; statement_wait: string }>(`SELECT
          current_setting('transaction_read_only') read_only,current_setting('transaction_isolation') isolation,
          current_setting('lock_timeout') lock_wait,current_setting('statement_timeout') statement_wait`);
        expect(settings.rows[0]).toEqual({ read_only: "on", isolation: "repeatable read", lock_wait: "2s", statement_wait: "30s" });
        verified = true;
      }
      return db.query<T>(statement, params);
    } };
    expect(await read(connection)).toEqual({ homes: [], deals: [], packs: [], checks: [], sourceEvidence: [] });
    expect(verified).toBe(true);
    expect(statements[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(statements.at(-1)).toBe("COMMIT");
    expect(statements.filter(statement => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|pg_advisory)\b/i.test(statement))).toEqual([]);
  });

  it("rolls back and propagates a read failure without leaving its connection in a transaction", async () => {
    const fault = new Error("Synthetic inventory query failure"), statements: string[] = [];
    const connection: RulesConnection = { async query<T>(statement: string, params?: unknown[]) {
      statements.push(statement);
      if (/FROM homes/.test(statement)) throw fault;
      return db.query<T>(statement, params);
    } };
    await expect(read(connection)).rejects.toBe(fault);
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect((await db.query<{ mode: string }>("SELECT current_setting('transaction_read_only') mode")).rows[0].mode).toBe("off");
    expect((await read()).homes).toEqual([]);
  });

  it("deduplicates referenced source/hash evidence across rules and releases", async () => {
    const pack = await imported(), evidenceReads: unknown[][] = [];
    const connection: RulesConnection = { async query<T>(statement: string, params?: unknown[]) {
      if (/FROM rule_sources s JOIN rule_source_snapshots p/.test(statement)) evidenceReads.push(params ?? []);
      return db.query<T>(statement, params);
    } };
    const result = await read(connection);
    expect(result.packs).toHaveLength(2);
    expect(result.checks).toEqual([]);
    expect(result.sourceEvidence).toEqual([{ sourceId: pack.sources[0].sourceId, snapshotHash: pack.sources[0].snapshots[0].hash, current: true }]);
    expect(evidenceReads).toEqual([[pack.sources[0].sourceId, pack.sources[0].snapshots[0].hash]]);
    expect(Object.keys(result.sourceEvidence[0]).sort()).toEqual(["current", "snapshotHash", "sourceId"]);
  });

  it("uses durable rule warnings and fails closed on overdue source evidence", async () => {
    const pack = await imported(), target = pack.rules[0];
    const evidence = await evidenceForRule(db, target, pack, now);
    if (!evidence.ok) throw new Error(evidence.code);
    await db.query(`INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,findings)
      VALUES ($1,1,'check',$2,$3,'pass','[]')`, [target.ruleId, ruleContentHash(target), evidence.evidenceHash]);
    expect((await read()).checks.map(row => row.ruleId)).toEqual([target.ruleId]);
    await db.query("UPDATE rule_status_projection SET status='needs-re-check' WHERE rule_id=$1", [target.ruleId]);
    const warned = await read();
    expect(warned.checks).toEqual([]);
    expect(warned.packs.every(pack => pack.rules[0].status === "needs-re-check")).toBe(true);
    await db.query("UPDATE rule_sources SET last_success_at='2026-01-01T00:00:00Z',next_due_at='2026-01-02T00:00:00Z'");
    expect((await read()).sourceEvidence[0].current).toBe(false);
  });
});
