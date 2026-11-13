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
import { saveIntake } from "../../lib/plans/intake";
import { commandFixture } from "../deals/command-fixtures";

const enabled = process.env.RLT44_POSTGRES === "1";
const binaries = "/opt/homebrew/opt/postgresql@14/bin";
let dir: string;
let admin: Client;
let pool: Pool;
let blocker: Client;
const port = 54354;

describe.skipIf(!enabled)("docs/specs/plan.md — intake Plan-lock races on local PostgreSQL", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rlt44-pg-"));
    execFileSync(join(binaries, "initdb"), ["-D", join(dir, "data"), "-U", "rlt44_local", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync(join(binaries, "pg_ctl"), ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"), "-o", `-h '' -k ${dir} -p ${port}`, "-w", "start"], { stdio: "pipe" });
    const connection = { host: dir, port, user: "rlt44_local", database: "postgres", statement_timeout: 10000 };
    admin = new Client(connection); blocker = new Client(connection);
    await admin.connect(); await blocker.connect();
    for (const name of readdirSync("drizzle").filter(n => /^\d{4}_.*\.sql$/.test(n)).sort()) await admin.query(readFileSync(join("drizzle", name), "utf8"));
    pool = new Pool({ ...connection, max: 4, application_name: "rlt44-intake-race" });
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
  it("concurrent actors wait for the Plan lock and only the original actor replays before stale checks", async () => {
    const f = await commandFixture();
    const plan = await ensurePlan(f.search.id);
    await blocker.query("begin");
    await blocker.query("select id from plans where id=$1 for update", [plan!.id]);
    const input = { mutationId: crypto.randomUUID(), expectedRevision: 0, answers: { "household.homeToSell": false } };
    const first = saveIntake(f.people.buyer, f.search.id, input);
    const second = saveIntake(f.people.partner, f.search.id, input);
    try {
      const deadline = Date.now() + 5000;
      let waiting = 0;
      while (Date.now() < deadline && waiting < 2) {
        waiting = (await admin.query("select count(*)::int as n from pg_stat_activity where application_name='rlt44-intake-race' and wait_event_type='Lock'")).rows[0].n;
        if (waiting < 2) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(2);
    } finally { await blocker.query("commit"); }
    const results = await Promise.all([first, second]);
    expect(results.filter(result => result.ok)).toEqual([{ ok: true, revision: 1 }]);
    expect(results.filter(result => !result.ok)).toEqual([{ ok: false, code: "validation" }]);
    const events = await admin.query("select actor_user_id,payload,mutation_id from plan_events where plan_id=$1 and event='plan.facts_saved'", [plan!.id]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].mutation_id).toBe(input.mutationId);
    expect(events.rows[0].payload.result).toEqual({ ok: true, revision: 1 });
    expect(await saveIntake(events.rows[0].actor_user_id, f.search.id, { ...input, expectedRevision: 999 })).toEqual({ ok: true, revision: 1 });
    const saved = (await admin.query("select facts from plans where id=$1", [plan!.id])).rows[0].facts;
    expect(saved.intake.revision).toBe(1);
    expect(saved.intake.household["household.homeToSell"].recordedByUserId).toBe(events.rows[0].actor_user_id);
  });
});
