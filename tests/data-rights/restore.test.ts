import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/pglite";
import type { AppDatabase } from "../../lib/db/client";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";

const authority = { origin: "https://realti.example", projectId: "fixture" };
describe("docs/specs/data-rights.md", () => {
  it("exports only opaque IDs/times/states and re-erases a restored household with the production stages", async () => {
    expect(existsSync("lib/data-rights/ledger.ts"), "strict restore ledger exists").toBe(true);
    const { exportDeletionLedger, replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const id = crypto.randomUUID(), searchId = crypto.randomUUID();
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','secret-email@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1);`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','secret-name-canary',$2)`, [searchId,id]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after) values ($1,$2,$2,'owner',gen_random_uuid(),'v1',now()-interval '1 day')`, [id,searchId]);
      const bytes = await client.dumpDataDir("none"); // local pre-erasure backup
      expect(await runSearchErasureWorker({ db, authority })).toMatchObject({ code: "ok", erased: 1 });
      const ledger = await exportDeletionLedger(db);
      expect(JSON.stringify(ledger)).not.toMatch(/secret|owner|locator|storage|requester/);
      // Real restoration, not recreating a test-only deletion algorithm.
      const { PGlite } = await import("@electric-sql/pglite");
      const restored = await PGlite.create({ loadDataDir: bytes });
      try {
        expect((await restored.query("select id from searches")).rows).toHaveLength(1);
        const restoredDb = drizzle(restored) as unknown as AppDatabase;
        expect(await replayDeletionLedger({ db: restoredDb, authority, ledger })).toMatchObject({ code: "ok", erased: 1 });
        expect((await restored.query("select id from searches")).rows).toHaveLength(0);
        expect(await replayDeletionLedger({ db: restoredDb, authority, ledger })).toMatchObject({ code: "ok", erased: 0 });
      } finally { await restored.close(); }
    } finally { await client.close(); }
  });

  it("rejects content-bearing or oversized ledgers and scripts never connect on dry run", async () => {
    expect(existsSync("scripts/export-deletion-ledger.ts")).toBe(true);
    const { parseDeletionLedger } = await import("../../lib/data-rights/ledger");
    expect(() => parseDeletionLedger({ version: 1, exportedAt: new Date().toISOString(), records: [], private: "body" })).toThrow();
    const { exportLedgerCli } = await import("../../scripts/export-deletion-ledger");
    const { replayErasuresCli } = await import("../../scripts/replay-search-erasures");
    const connect = vi.spyOn(Client.prototype, "connect").mockImplementation(() => { throw new Error("must not connect"); });
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await exportLedgerCli([], {}); await replayErasuresCli([], {});
      expect(connect).not.toHaveBeenCalled();
      await expect(exportLedgerCli(["--apply", "--output=/tmp/fixture-ledger.json"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(replayErasuresCli(["--apply", "--input=/tmp/fixture-ledger.json"], {})).rejects.toThrow("explicit DATABASE_URL");
    } finally { vi.restoreAllMocks(); }
  });
  it("preserves fractional PostgreSQL deadlines through export/replay and leaves future requests undoable by their owner", async () => {
    const { exportDeletionLedger,replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const requestId = crypto.randomUUID(), searchId = crypto.randomUUID();
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`, [searchId,requestId]);
      await client.query(`insert into memberships (search_id,user_id,role) values ($1,'owner','buyer')`, [searchId]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,requester_user_id_snapshot,mutation_id,copy_version,requested_at,purge_after)
        values ($1,$2,$2,'owner','owner',gen_random_uuid(),'v1','2026-01-01T00:00:00.654321Z','2099-01-01T00:00:00.123456Z')`, [requestId,searchId]);
      const ledger = await exportDeletionLedger(db);
      expect(ledger.records[0].requestedAt).toBe("2026-01-01T00:00:00.654321Z");
      expect(ledger.records[0].purgeAfter).toBe("2099-01-01T00:00:00.123456Z");
      await client.query("delete from data_deletion_requests");
      expect(await replayDeletionLedger({ db,authority,ledger })).toMatchObject({ code: "ok",erased: 0 });
      expect((await client.query(`select to_char(purge_after at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff, requester_user_id,state from data_deletion_requests`)).rows)
        .toEqual([{ cutoff: "2099-01-01T00:00:00.123456Z",requester_user_id: "owner",state: "pending" }]);
      const { setTestDb } = await import("../../lib/db/client");
      const { undoSearchDeletion } = await import("../../lib/data-rights/deletion");
      setTestDb(db);
      try { expect(await undoSearchDeletion({ userId: "owner",sessionCreatedAt: new Date() },searchId)).toEqual({ ok: true }); }
      finally { setTestDb(null); }
    } finally { await client.close(); }
  });

});
