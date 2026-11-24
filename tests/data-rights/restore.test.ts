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

  it("exports and replays canonical PostgreSQL UUIDs regardless of version or variant bits", async () => {
    const { exportDeletionLedger,replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const id = "11111111-1111-1111-1111-111111111111", searchId = "22222222-2222-2222-2222-222222222222";
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`, [searchId,id]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,'owner','33333333-3333-3333-3333-333333333333','v1',now()-interval '1 day')`, [id,searchId]);
      const ledger = await exportDeletionLedger(db);
      expect(ledger.records[0]).toMatchObject({ id,searchIdSnapshot: searchId,mutationId: "33333333-3333-3333-3333-333333333333" });
      expect(await replayDeletionLedger({ db,authority,ledger })).toMatchObject({ code: "ok",erased: 1 });
      expect((await client.query("select id from searches")).rows).toHaveLength(0);
    } finally { await client.close(); }
  });

  it("durably advances imports of the same ledger across bounded runs before resuming due erasures", async () => {
    const { replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const ids = ["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222","33333333-3333-4333-8333-333333333333"];
    const records = ids.map(id => ({ id,searchIdSnapshot: crypto.randomUUID(),mutationId: crypto.randomUUID(),requestedAt: "2020-01-01T00:00:00.000001Z",purgeAfter: "2020-01-08T00:00:00.000001Z",state: "pending" as const }));
    const ledger = { version: 1,exportedAt: new Date().toISOString(),records: [...records].reverse() };
    let elapsed = 0, lastCursor: string | null = null;
    const now = vi.spyOn(performance,"now").mockImplementation(() => elapsed);
    const transaction = db.transaction.bind(db);
    const intercept = vi.spyOn(db,"transaction").mockImplementation(async (...args) => {
      const value = await transaction(...args);
      const state = (await client.query<{ cursor: string | null }>("select to_jsonb(r)->>'replay_cursor' as cursor from data_rights_runtime r")).rows[0];
      if (state?.cursor && state.cursor !== lastCursor) { elapsed += 1000; lastCursor = state.cursor; }
      return value;
    });
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      for (const record of records) await client.query("insert into searches (id,owner_user_id,name) values ($1,'owner','Home')", [record.searchIdSnapshot]);
      for (let n=0;n<3;n++) {
        expect(await replayDeletionLedger({ db,authority,ledger,budgetMs: 1000 })).toMatchObject({ code: "incomplete" });
        expect((await client.query<{ count: number }>("select count(*)::int as count from data_deletion_requests")).rows[0].count).toBe(n+1);
        expect((await client.query<{ cursor: string | null }>("select to_jsonb(r)->>'replay_cursor' as cursor from data_rights_runtime r")).rows[0].cursor).toBe(ids[n]);
        await expect(replayDeletionLedger({ db,authority,ledger: { ...ledger,exportedAt: "2099-01-01T00:00:00Z" } })).rejects.toThrow("stop for owner review");
      }
      expect(await replayDeletionLedger({ db,authority,ledger,budgetMs: 1000,maxPages: 1 })).toMatchObject({ code: "incomplete" });
      expect(await replayDeletionLedger({ db,authority,ledger,budgetMs: 1000 })).toMatchObject({ code: "ok",erased: 3 });
      expect((await client.query("select id from searches")).rows).toHaveLength(0);
      expect((await client.query("select replay_ledger_hash,replay_cursor,replay_generation from data_rights_runtime")).rows).toEqual([{ replay_ledger_hash: null,replay_cursor: null,replay_generation: null }]);
    } finally { intercept.mockRestore(); now.mockRestore(); await client.close(); }
  });

  it("resumes an existing erasure stage/cursor during replay instead of rewinding its manifest stages", async () => {
    const { exportDeletionLedger,replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const id = crypto.randomUUID(),searchId = crypto.randomUUID(),homeId = crypto.randomUUID();
    const previous = "11111111-1111-1111-1111-111111111111",next = "22222222-2222-2222-2222-222222222222";
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`,[searchId,id]);
      await client.query(`insert into homes (id,search_id,saved_by_user_id,source,source_url,canonical_url) values ($1,$2,'owner','other','https://example.com','https://example.com')`,[homeId,searchId]);
      await client.query(`insert into comments (id,home_id,author_user_id,author_role,body) values ($1,$2,'owner','buyer','remaining')`,[next,homeId]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,mutation_id,copy_version,purge_after,state,stage,cursor)
        values ($1,$2,$2,gen_random_uuid(),'v1',now()-interval '1 day','erasing','erase_comments',$3)`,[id,searchId,previous]);
      const ledger = await exportDeletionLedger(db);
      expect(await replayDeletionLedger({ db,authority,ledger,maxPages: 1 })).toMatchObject({ code: "incomplete" });
      expect((await client.query("select id from comments")).rows).toHaveLength(0);
      expect((await client.query("select stage,cursor from data_deletion_requests")).rows).toEqual([{ stage: "erase_comments",cursor: next }]);
      expect(await replayDeletionLedger({ db,authority,ledger })).toMatchObject({ code: "ok",erased: 1 });
    } finally { await client.close(); }
  });

  it("honours cancelled predecessors even when their UUID sorts after the replacement request", async () => {
    const { replayDeletionLedger } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const oldId = "ffffffff-ffff-ffff-ffff-ffffffffffff",newId = "11111111-1111-1111-1111-111111111111",searchId = crypto.randomUUID();
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`,[searchId,oldId]);
      const oldMutation = crypto.randomUUID();
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,'owner',$3,'v1',now()-interval '1 day')`,[oldId,searchId,oldMutation]);
      const ledger = { version: 1,exportedAt: new Date().toISOString(),records: [
        { id: oldId,searchIdSnapshot: searchId,mutationId: oldMutation,requestedAt: "2020-01-01T00:00:00Z",purgeAfter: "2020-01-08T00:00:00Z",state: "cancelled" },
        { id: newId,searchIdSnapshot: searchId,mutationId: crypto.randomUUID(),requestedAt: "2026-01-01T00:00:00Z",purgeAfter: "2099-01-01T00:00:00Z",state: "pending" },
      ] };
      expect(await replayDeletionLedger({ db,authority,ledger })).toMatchObject({ code: "ok",erased: 0 });
      expect((await client.query("select deletion_request_id from searches")).rows).toEqual([{ deletion_request_id: newId }]);
      expect((await client.query("select state from data_deletion_requests where id=$1",[oldId])).rows).toEqual([{ state: "cancelled" }]);
    } finally { await client.close(); }
  });

  it("refuses a pending ledger for a cancelled database request and leaves its search unfenced", async () => {
    const { exportDeletionLedger,replayDeletionLedger,LedgerError } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const id = crypto.randomUUID(),searchId = crypto.randomUUID();
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`,[searchId,id]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,'owner',gen_random_uuid(),'v1','2099-01-01T00:00:00.123456Z')`,[id,searchId]);
      const ledger = await exportDeletionLedger(db);
      await client.exec(`update data_deletion_requests set state='cancelled',cancelled_at=clock_timestamp(),requester_user_id=null,requester_user_id_snapshot=null;
        update searches set deletion_request_id=null`);
      await expect(replayDeletionLedger({ db,authority,ledger })).rejects.toBeInstanceOf(LedgerError);
      expect((await client.query("select state,requester_user_id from data_deletion_requests")).rows).toEqual([{ state: "cancelled",requester_user_id: null }]);
      expect((await client.query("select deletion_request_id from searches")).rows).toEqual([{ deletion_request_id: null }]);
      expect((await client.query("select replay_cursor from data_rights_runtime")).rows).toEqual([{ replay_cursor: null }]);
    } finally { await client.close(); }
  });

  it("refuses a ledger deadline earlier by one PostgreSQL microsecond without shortening the stored deadline", async () => {
    const { exportDeletionLedger,replayDeletionLedger,LedgerError } = await import("../../lib/data-rights/ledger");
    const client = await createTestDatabase();
    const db = drizzle(client) as unknown as AppDatabase;
    const id = crypto.randomUUID(),searchId = crypto.randomUUID();
    try {
      await client.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
        insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
      await client.query(`insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'owner','Home',$2)`,[searchId,id]);
      await client.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after)
        values ($1,$2,$2,'owner',gen_random_uuid(),'v1','2099-01-01T00:00:00.123457Z')`,[id,searchId]);
      const ledger = await exportDeletionLedger(db);
      ledger.records[0].purgeAfter = "2099-01-01T00:00:00.123456Z";
      await expect(replayDeletionLedger({ db,authority,ledger })).rejects.toBeInstanceOf(LedgerError);
      expect((await client.query(`select state,to_char(purge_after at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff from data_deletion_requests`)).rows)
        .toEqual([{ state: "pending",cutoff: "2099-01-01T00:00:00.123457Z" }]);
      expect((await client.query("select deletion_request_id from searches")).rows).toEqual([{ deletion_request_id: id }]);
      expect((await client.query("select replay_cursor from data_rights_runtime")).rows).toEqual([{ replay_cursor: null }]);
    } finally { await client.close(); }
  });

});
