// Isolated, Unix-socket-only PostgreSQL. No DATABASE_URL is read.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { ensurePlan } from "../../lib/plans/commands";
import { generatePlan } from "../../lib/plans/generation";
import { commandFixture } from "../deals/command-fixtures";

const enabled = process.env.RLT45_POSTGRES === "1";
const binaries = "/opt/homebrew/opt/postgresql@14/bin";
let dir: string;
let admin: Client;
let pool: Pool;
let blocker: Client;
const port = 54356;

describe.skipIf(!enabled)("docs/specs/plan.md — generation Plan-lock races on local PostgreSQL", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rlt45-pg-"));
    execFileSync(join(binaries, "initdb"), ["-D", join(dir, "data"), "-U", "rlt45_local", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync(join(binaries, "pg_ctl"), ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"), "-o", `-h '' -k ${dir} -p ${port}`, "-w", "start"], { stdio: "pipe" });
    const connection = { host: dir, port, user: "rlt45_local", database: "postgres", statement_timeout: 10000 };
    admin = new Client(connection); blocker = new Client(connection);
    await admin.connect(); await blocker.connect();
    for (const name of readdirSync("drizzle").filter(n => /^\d{4}_.*\.sql$/.test(n)).sort()) await admin.query(readFileSync(join("drizzle", name), "utf8"));
    pool = new Pool({ ...connection, max: 4, application_name: "rlt45-intake-race" });
    setTestDb(drizzle(pool, { schema }));
  }, 60000);
  afterAll(async () => {
    setTestDb(null);
    await pool?.end(); await blocker?.end(); await admin?.end();
    if (dir) {
      try { execFileSync(join(binaries, "pg_ctl"), ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" }); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
  it("concurrent same-proposal builds serialize and create no duplicate Steps or events", async () => {
    const f = await commandFixture();
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const input = { mutationId: crypto.randomUUID(), expectedRevision: 0 };
    const first = generatePlan(f.people.buyer, f.search.id, input);
    const second = generatePlan(f.people.partner, f.search.id, { ...input, mutationId: crypto.randomUUID() });
    try {
      const deadline = Date.now() + 5000;
      let waiting = 0;
      while (Date.now() < deadline && waiting < 2) {
        waiting = (await admin.query("select count(*)::int as n from pg_stat_activity where application_name='rlt45-intake-race' and wait_event_type='Lock'")).rows[0].n;
        if (waiting < 2) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(2);
    } finally { await blocker.query("commit"); }
    expect(await Promise.all([first, second])).toEqual([{ ok: true, revision: 0 }, { ok: true, revision: 0 }]);
    const events = await admin.query("select event,payload from plan_events where plan_id=$1", [plan!.id]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].event).toBe("plan.steps_generated");
    expect(events.rows[0].payload.result).toEqual({ ok: true, revision: 0 });
    expect(events.rows[0].payload.versions).toEqual(events.rows[0].payload.stepIds.map(() => null));
    const duplicate = await admin.query("select context_key,semantic_key,count(*) from plan_step_origins where plan_id=$1 group by context_key,semantic_key having count(*) > 1", [plan!.id]);
    expect(duplicate.rows).toEqual([]);
    const counts = await admin.query("select (select count(*)::int from steps where plan_id=$1) as steps, (select count(*)::int from plan_step_origins where plan_id=$1) as origins", [plan!.id]);
    expect(counts.rows[0].steps).toBeGreaterThan(4);
    expect(counts.rows[0].steps).toBe(counts.rows[0].origins);
  });
});
