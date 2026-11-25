import { mkdtemp,readFile,readdir,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { AppDatabase } from "../../lib/db/client";
import { erasureStages } from "../../lib/data-rights/erasure";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { applySchemaCli } from "../../scripts/apply-data-rights-schema";
import { exportLedgerCli } from "../../scripts/export-deletion-ledger";
import { replayErasuresCli } from "../../scripts/replay-search-erasures";
import { exportDeletionLedger,parseDeletionLedger } from "../../lib/data-rights/ledger";

const boundary = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock("../../scripts/state-pack-script",async importOriginal => {
  const actual = await importOriginal<typeof import("../../scripts/state-pack-script")>();
  return { ...actual,isMain: () => false,targetClient: () => boundary.client };
});
let db: Awaited<ReturnType<typeof createTestDatabase>>;
let directory: string;
let connect: ReturnType<typeof vi.fn>;
let query: ReturnType<typeof vi.fn>;
const env = { DATABASE_URL: "postgres://fixture:secret-canary@invalid.example/local_fixture" };

describe("docs/specs/data-rights.md — private operational CLI counts",() => {
  beforeEach(async () => {
    db = await createTestDatabase();
    directory = await mkdtemp(join(tmpdir(),"realti-ops-cli-"));
    connect = vi.fn(async () => {});
    // pg's connection boundary alone is substituted. Every operation and count
    // executes real SQL in this disposable PGlite fixture.
    query = vi.fn((statement: string | { text: string },parameters?: unknown[]) => db.query(typeof statement === "string" ? statement : statement.text,parameters));
    boundary.client = { connect,end: vi.fn(async () => {}),query };
    await db.exec(`insert into "user" (id,name,email,email_verified,created_at,updated_at)
      values ('private-owner-canary','private-name-canary','private-email@example.com',true,now(),now());
      insert into data_rights_runtime (worker_origin,project_id,generation) values ('https://realti.example','fixture',1)`);
    for (const state of ["pending","erasing","cleanup_pending","cancelled"]) await db.query(`insert into data_deletion_requests
      (search_id_snapshot,requester_user_id,mutation_id,copy_version,purge_after,state,last_error)
      values (gen_random_uuid(),'private-owner-canary',gen_random_uuid(),'v1',now()+interval '1 day',$1,'inventory')`,[state]);
  });
  afterEach(async () => { vi.restoreAllMocks(); await db.close(); await rm(directory,{ recursive: true,force: true }); });

  it("keeps every default preview offline, without querying quarantine counts",async () => {
    vi.spyOn(console,"log").mockImplementation(() => {});
    const before = await readdir(directory);
    await applySchemaCli([],env);
    await exportLedgerCli([],env);
    await replayErasuresCli([`--input=${join(directory,"missing-ledger.json")}`],env);
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual(before);
  });
  it("prints the global operational count after explicit schema apply",async () => {
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    await applySchemaCli(["--apply"],env);
    expect(output.mock.calls.flat().join("\n")).toContain("quarantined: 2");
    expect(output.mock.calls.flat().join("\n")).not.toMatch(/private-|secret-canary/);
  });
  it("prints quarantine counts separately while preserving the strict opaque ledger file",async () => {
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    const path = join(directory,"ledger.json");
    await exportLedgerCli(["--apply",`--output=${path}`],env);
    expect(output.mock.calls.flat().join("\n")).toContain("quarantined: 2");
    const bytes = await readFile(path,"utf8");
    expect(() => parseDeletionLedger(bytes)).not.toThrow();
    expect(Object.keys(JSON.parse(bytes)).sort()).toEqual(["exportedAt","records","version"]);
    expect(bytes).not.toMatch(/quarantined|private-|secret-canary/);
  });
  it("prints fixed manual quarantine repair steps and rerun wording without clearing or exposing requests",async () => {
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    const path = join(directory,"ledger.json");
    const bytes = JSON.stringify({ version: 1,exportedAt: new Date().toISOString(),records: [] });
    await writeFile(path,bytes);
    const before = (await db.query<{ id: string; search_id_snapshot: string; state: string; last_error: string }>("select id,search_id_snapshot,state,last_error from data_deletion_requests order by id")).rows;
    await expect(replayErasuresCli(["--apply",`--input=${path}`],env)).rejects.toThrow("Replay unfinished; keep traffic disabled. Rerun the same command with the same ledger after owner review.");
    expect(output.mock.calls.flat()).toEqual([
      "Replay summary: 0 database targets erased; quarantined: 2.",
      [
        "Inventory quarantine repair (manual owner steps):",
        "1. Inspect quarantined requests:",
        "select id, stage, search_id_snapshot from data_deletion_requests where last_error='inventory' and state in ('pending','erasing');",
        "2. Repair the cause: unknown stage, searches.deletion_request_id not pointing to the request, or unregistered table rows.",
        "Unknown stage only: restart from the first erasure stage and clear its cursor while retaining inventory:",
        `update data_deletion_requests set stage='${erasureStages[0].name}', cursor=null where id=$1 and last_error='inventory';`,
        "Never change stage without clearing cursor in the same update.",
        "3. After repairing the cause, clear the inventory error for one inspected request:",
        "update data_deletion_requests set last_error=null where id=$1 and last_error='inventory';",
        "Bind $1 to exactly one inspected request. These SQL statements are printed only; replay does not execute them.",
        "psql 16+: omit the final semicolon, then use \\bind <id> followed by \\g; or replace $1 with the inspected request's quoted ID.",
        "4. Rerun the same command with the same ledger.",
      ].join("\n"),
    ]);
    const printed = output.mock.calls.flat().join("\n");
    expect(printed).not.toMatch(/private-|secret-canary|resume/i);
    for (const row of before) {
      expect(printed).not.toContain(row.id);
      expect(printed).not.toContain(row.search_id_snapshot);
    }
    const executed = query.mock.calls.map(([statement]) => typeof statement === "string" ? statement : statement.text);
    expect(executed.some(text => /update\s+(?:public\.)?data_deletion_requests\b[\s\S]*\bset\b[\s\S]*\blast_error\s*=\s*null/i.test(text))).toBe(false);
    expect((await db.query("select id,search_id_snapshot,state,last_error from data_deletion_requests order by id")).rows).toEqual(before);
    expect(await readFile(path,"utf8")).toBe(bytes);
  });

  it("uses rerun wording for a nonquarantine processing failure without printing repair SQL",async () => {
    await db.exec(`update data_deletion_requests set last_error=null;
      create function fail_replay_worker_claim() returns trigger language plpgsql as $$
        begin if new.lease_token is not null then raise exception 'fixture worker failure'; end if; return new; end $$;
      create trigger fail_replay_worker_claim before update on data_rights_runtime for each row execute function fail_replay_worker_claim()`);
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    const path = join(directory,"ledger.json");
    await writeFile(path,JSON.stringify({ version: 1,exportedAt: new Date().toISOString(),records: [] }));
    await expect(replayErasuresCli(["--apply",`--input=${path}`],env)).rejects.toThrow("Replay unfinished; keep traffic disabled. Rerun the same command with the same ledger after owner review.");
    expect(output.mock.calls.flat()).toEqual(["Replay summary: 0 database targets erased; quarantined: 0."]);
    expect(output.mock.calls.flat().join("\n")).not.toMatch(/resume|update data_deletion_requests|fixture worker failure/i);
  });

  it("refuses verification when quarantine appears after the worker's final snapshot",async () => {
    await db.exec("update data_deletion_requests set last_error=null");
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    const path = join(directory,"ledger.json");
    await writeFile(path,JSON.stringify({ version: 1,exportedAt: new Date().toISOString(),records: [] }));
    let injectAfterCommit = false;
    let injected = false;
    query.mockImplementation(async (statement: string | { text: string },parameters?: unknown[]) => {
      const text = typeof statement === "string" ? statement : statement.text;
      const result = await db.query(text,parameters);
      // A second operator changes another request once the worker releases its
      // runtime lease. The CLI's later count must overrule its stale OK result.
      if (/update data_rights_runtime set lease_token = null, lease_expires_at = null/i.test(text)) injectAfterCommit=true;
      if (/^commit$/i.test(text.trim()) && injectAfterCommit && !injected) {
        await db.exec("update data_deletion_requests set last_error='inventory' where state='pending'");
        injected=true;
      }
      return result;
    });
    let rejected: unknown;
    try { await replayErasuresCli(["--apply",`--input=${path}`],env); }
    catch (error) { rejected=error; }
    expect(injected).toBe(true);
    expect((await db.query("select replay_ledger_hash,replay_cursor,replay_generation from data_rights_runtime")).rows).toEqual([
      { replay_ledger_hash: null,replay_cursor: null,replay_generation: null },
    ]);
    expect(output.mock.calls.flat().join("\n")).toContain("quarantined: 1");
    expect(rejected).toMatchObject({ message: expect.stringContaining("Replay unfinished") });
    expect(output.mock.calls.flat().join("\n")).not.toContain("Replay verified");
  });
  it("repairs an unknown stage and stale cursor with the printed SQL before rerunning the same ledger and manifesting every photo",async () => {
    expect(erasureStages[0].name).toBe("adopt_output_manifests");
    await db.exec("delete from data_deletion_requests");
    const searchId = crypto.randomUUID(),requestId = crypto.randomUUID(),homeId = crypto.randomUUID();
    const staleCursor = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    await db.query("insert into searches (id,owner_user_id,name,deletion_request_id) values ($1,'private-owner-canary','private-name-canary',$2)",[searchId,requestId]);
    await db.query(`insert into homes (id,search_id,saved_by_user_id,source,source_url,canonical_url)
      values ($1,$2,'private-owner-canary','other','https://example.com','https://example.com')`,[homeId,searchId]);
    const locators = ["homes/photo-a","homes/photo-b","homes/unpublished-converted"];
    for (let n=0;n<2;n++) await db.query(`insert into photos (id,home_id,storage_key,content_type,byte_size,position,uploaded_by_user_id)
      values ($1,$2,$3,'image/webp',1,$4,'private-owner-canary')`,[crypto.randomUUID(),homeId,locators[n],n]);
    // This pre-PUT locator must be adopted by the very first stage. A stale high
    // cursor would skip it even if later photo stages happened to start fresh.
    await db.query(`insert into data_rights_cleanup_objects (search_id_snapshot,provider_kind,object_id,locator,earliest_safe_delete)
      values ($1,'photo',gen_random_uuid(),$2,now())`,[searchId,locators[2]]);
    await db.query(`insert into data_deletion_requests (id,search_id,search_id_snapshot,requester_user_id,mutation_id,copy_version,
      requested_at,purge_after,state,stage,cursor)
      values ($1,$2,$2,'private-owner-canary',gen_random_uuid(),'v1',now()-interval '8 days',now()-interval '1 day','erasing','unknown-stage',$3)`,[requestId,searchId,staleCursor]);
    const ledger = await exportDeletionLedger(drizzle(db) as unknown as AppDatabase);
    const bytes = JSON.stringify(ledger),path = join(directory,"same-ledger.json");
    await writeFile(path,bytes);
    const args = ["--apply",`--input=${path}`];
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    await expect(replayErasuresCli(args,env)).rejects.toThrow("Replay unfinished");
    expect((await db.query("select stage,cursor,last_error from data_deletion_requests where id=$1",[requestId])).rows)
      .toEqual([{ stage: "unknown-stage",cursor: staleCursor,last_error: "inventory" }]);
    const instructions = output.mock.calls.flat().map(String).join("\n");
    expect(instructions).not.toContain(requestId);
    const repairSql = instructions.split("\n").filter(line => line.startsWith("update data_deletion_requests "));
    expect(repairSql).toHaveLength(2);
    // The owner restarts the unknown stage first, retaining quarantine until
    // repair is inspected, then clears it with the separate printed statement.
    await db.query(repairSql[0],[requestId]);
    expect((await db.query("select stage,cursor,last_error from data_deletion_requests where id=$1",[requestId])).rows)
      .toEqual([{ stage: erasureStages[0].name,cursor: null,last_error: "inventory" }]);
    await db.query(repairSql[1],[requestId]);
    expect((await db.query("select stage,cursor,last_error from data_deletion_requests where id=$1",[requestId])).rows)
      .toEqual([{ stage: erasureStages[0].name,cursor: null,last_error: null }]);
    output.mockClear();
    await replayErasuresCli(args,env);
    expect(output.mock.calls.flat().join("\n")).toContain("Replay verified");
    expect((await db.query("select locator from data_rights_cleanup_objects where request_id=$1 order by locator",[requestId])).rows)
      .toEqual(locators.map(locator => ({ locator })));
    expect((await db.query("select id from searches where id=$1",[searchId])).rows).toHaveLength(0);
    expect((await db.query("select state from data_deletion_requests where id=$1",[requestId])).rows).toEqual([{ state: "cleanup_pending" }]);
    expect(await readFile(path,"utf8")).toBe(bytes);
  });

});
