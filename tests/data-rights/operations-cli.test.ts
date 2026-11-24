import { mkdtemp,readFile,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { applySchemaCli } from "../../scripts/apply-data-rights-schema";
import { exportLedgerCli } from "../../scripts/export-deletion-ledger";
import { replayErasuresCli } from "../../scripts/replay-search-erasures";
import { parseDeletionLedger } from "../../lib/data-rights/ledger";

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
    await applySchemaCli([],env);
    await exportLedgerCli([],env);
    await replayErasuresCli([],env);
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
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
  it("prints a safe count summary before rejecting an unfinished replay",async () => {
    const output = vi.spyOn(console,"log").mockImplementation(() => {});
    const path = join(directory,"ledger.json");
    await writeFile(path,JSON.stringify({ version: 1,exportedAt: new Date().toISOString(),records: [] }));
    await expect(replayErasuresCli(["--apply",`--input=${path}`],env)).rejects.toThrow("Replay unfinished");
    expect(output.mock.calls.flat().join("\n")).toContain("quarantined: 2");
    expect(output.mock.calls.flat().join("\n")).not.toMatch(/private-|secret-canary/);
  });
});
