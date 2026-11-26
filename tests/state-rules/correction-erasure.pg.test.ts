// Explicit disposable-PG17 lane only. Clone the owned fixture; never erase its
// immutable versions or terminate another session to obtain a template clone.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { eraseAccountCorrections, eraseAccountCorrectionsStandalone } from "../../lib/data-rights/account-corrections";
import { resolveRuleReviewItem } from "../../lib/state-rules/review-queue";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { importStatePack } from "../../lib/state-rules/packs";
import { actorId, publicPack } from "./storage-fixtures";

const base = "realti_ci_hardening";
function erasureTarget(database: string) {
  const explicit = process.env.RLT38_ERASURE_DATABASE_URL;
  if (!explicit) throw new Error("RLT38_ERASURE_DATABASE_URL must name the fresh owned erasure lane");
  const target = new URL(explicit);
  if (target.protocol !== "postgresql:" || target.hostname !== "127.0.0.1" || target.port !== "55034" || target.pathname !== `/${base}` || target.username !== "realti_test" || target.search || target.hash) {
    throw new Error("Not the fresh owned RLT-38 erasure lane on 127.0.0.1:55034");
  }
  target.pathname = `/${database}`;
  return target.href;
}
async function connect(database: string) {
  const db = new Client({ connectionString: erasureTarget(database), connectionTimeoutMillis: 3000 });
  await db.connect();
  const guard = (await db.query("SELECT current_database() AS db,current_user AS role,current_setting('server_version_num') AS version")).rows[0];
  if (guard.db !== database || guard.role !== "realti_test" || !guard.version.startsWith("17")) {
    await db.end(); throw new Error("Not the owned disposable Postgres 17 fixture");
  }
  return db;
}
function holdCommit(client: Client) {
  let entered!: () => void; let release!: () => void;
  const held = new Promise<void>(resolve => { entered = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  const db: RulesConnection = { query: async <T>(sql: string, params?: unknown[]) => {
    if (sql === "COMMIT") { entered(); await released; }
    return { rows: (await client.query(sql, params)).rows as T[] };
  } };
  return { db, held, release };
}
async function waitingForLock(observer: Client, db: Client) {
  const pid = Number((await db.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
  return async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await observer.query("SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock'", [pid])).rows.length) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("Expected correction row-lock contention");
  };
}
describe.skipIf(process.env.RLT38_SCHEMA_POSTGRES !== "1")("docs/specs/state-rules.md and data-rights.md: correction cleanup on Postgres 17", () => {
  it("serializes account cleanup with owner disposition in both orders, preserving idempotent tombstones", async () => {
    const scratch = `realti_rlt38_erasure_${randomUUID().replaceAll("-", "")}`;
    const maintenance = await connect("postgres");
    let created = false; let first: Client | undefined; let second: Client | undefined;
    const releases: (() => void)[] = [];
    try {
      expect((await maintenance.query("SELECT pid FROM pg_stat_activity WHERE datname=$1", [base])).rows, "owned template must have no clients; never terminate other sessions").toEqual([]);
      await maintenance.query(`CREATE DATABASE "${scratch}" TEMPLATE "${base}"`); created = true;
      first = await connect(scratch); second = await connect(scratch);
      const blockedFirst = await waitingForLock(maintenance, first);
      const blockedSecond = await waitingForLock(maintenance, second);
      await first.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES
        ($1,'erased@example.invalid',true,now(),now()),('erasure-review-owner','review@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: erasureTarget(scratch), importedBy: actorId, connect: async () => first! });
      const owner = { userId: "erasure-review-owner", email: "review@example.invalid" };
      const env = { RULES_ADMIN_EMAIL: owner.email };
      const insert = async () => (await first!.query(`INSERT INTO rule_corrections(rule_id,version,submitter_id,submitter_attribution,submitter_role,category,field,suggested_value,source_id,locator)
        VALUES ('TX.forms.review',1,$1,'recorded','agent','wording','private-field','"private-value"','trec-forms','{"section":"private-locator"}') RETURNING id`, [actorId])).rows[0].id as string;
      const row = async (id: string) => (await first!.query("SELECT * FROM rule_corrections WHERE id=$1", [id])).rows[0];

      const erasedFirst = await insert();
      const before = await row(erasedFirst);
      await first.query("BEGIN");
      try {
        await first.query(`UPDATE "user" SET name='outer transaction canary' WHERE id=$1`, [actorId]);
        expect(await eraseAccountCorrections(actorId, { db: first })).toEqual({ scrubbed: 1 });
        expect(await eraseAccountCorrections(actorId, { db: first })).toEqual({ scrubbed: 0 });
        expect(await row(erasedFirst)).toMatchObject({ revision: 2, submitter_id: null, submitter_role: null, field: null });
        // A separate connection must still see both original records: the
        // primitive cannot commit either cleanup or another account stage.
        expect((await second.query("SELECT * FROM rule_corrections WHERE id=$1", [erasedFirst])).rows[0]).toEqual(before);
        expect((await second.query('SELECT name FROM "user" WHERE id=$1', [actorId])).rows).toEqual([{ name: null }]);
        const scrubbed = await row(erasedFirst);
        await first.query('DELETE FROM "user" WHERE id=$1', [actorId]);
        expect(await row(erasedFirst)).toEqual(scrubbed);
      } finally { await first.query("ROLLBACK"); }
      expect(await row(erasedFirst)).toEqual(before);
      expect((await first.query('SELECT name FROM "user" WHERE id=$1', [actorId])).rows).toEqual([{ name: null }]);
      const erasureBarrier = holdCommit(first); releases.push(erasureBarrier.release);
      const erasing = eraseAccountCorrectionsStandalone(actorId, { db: erasureBarrier.db });
      await erasureBarrier.held;
      const stale = resolveRuleReviewItem(second, owner, { itemId: erasedFirst, expectedRevision: 1, disposition: "dismissed", reason: "private-resolution" }, env);
      await blockedSecond(); erasureBarrier.release();
      expect(await erasing).toEqual({ scrubbed: 1 });
      expect(await stale).toMatchObject({ ok: false, code: "stale_rule" });
      expect(await row(erasedFirst)).toMatchObject({ state: "pending", revision: 2, submitter_id: null, submitter_role: null, field: null, resolved_by: null, disposition_reason: null });

      const resolvedFirst = await insert();
      const resolverBarrier = holdCommit(second); releases.push(resolverBarrier.release);
      const resolving = resolveRuleReviewItem(resolverBarrier.db, owner, { itemId: resolvedFirst, expectedRevision: 1, disposition: "resolved", reason: "private-resolution" }, env);
      await resolverBarrier.held;
      const cleanup = eraseAccountCorrectionsStandalone(actorId, { db: first });
      await blockedFirst(); resolverBarrier.release();
      expect(await resolving).toMatchObject({ ok: true, revision: 2 });
      expect(await cleanup).toEqual({ scrubbed: 1 });
      const tombstones = [await row(erasedFirst), await row(resolvedFirst)];
      expect(tombstones[1]).toMatchObject({ state: "resolved", revision: 3, submitter_id: null, submitter_role: null, field: null, source_id: null, resolved_by: null, disposition_reason: null, resolved_attribution: "erased" });
      expect(JSON.stringify(tombstones)).not.toContain("private-");
      expect(await eraseAccountCorrectionsStandalone(actorId, { db: first })).toEqual({ scrubbed: 0 });
      await first.query('DELETE FROM "user" WHERE id=$1', [actorId]);
      expect([await row(erasedFirst), await row(resolvedFirst)]).toEqual(tombstones);
    } finally {
      for (const release of releases) release();
      await first?.end(); await second?.end();
      if (created) await maintenance.query(`DROP DATABASE "${scratch}"`);
      await maintenance.end();
    }
  });
});
