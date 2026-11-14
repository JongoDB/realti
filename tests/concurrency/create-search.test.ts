import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { inviteMember } from "../../lib/invites";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { createHardeningPool } from "./postgres";

let pool: Pool;
let blocker: PoolClient;
let admin: PoolClient;
let memory: MemoryMailer;
const actor = "rlt134b-buyer";
async function twoWaiters() {
  const deadline = Date.now() + 5000;
  let n = 0;
  while (n < 2 && Date.now() < deadline) {
    n = (await admin.query("select count(*)::int as n from pg_stat_activity where application_name='rlt134b-race' and wait_event_type='Lock'")).rows[0].n;
    if (n < 2) await new Promise(resolve => setTimeout(resolve, 25));
  }
  expect(n).toBe(2);
}

describe("docs/specs/search-management.md", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = "rlt134b-race";
    admin = await pool.connect();
    blocker = await pool.connect();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));

  }, 60000);
  afterAll(async () => {
    setTestDb(null); setMailerForTests(null); vi.unstubAllEnvs();
    await blocker?.query("rollback");
    blocker?.release(); admin?.release();
    await pool?.end();
  });
  beforeEach(async () => {
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "test1", keys: { test1: "synthetic-rlt134b-mail-hash-key-local-tests-only" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "test1", keys: { test1: "synthetic-rlt134b-unsubscribe-key-local-tests-only" } }));
    memory = new MemoryMailer(); setMailerForTests(memory);
    await admin.query("truncate mail_attempts, mail_suppressions, mail_webhook_receipts, notification_runtime, searches cascade");
    await admin.query('delete from "user"');
    await admin.query('insert into "user" (id,email,email_verified,created_at,updated_at) values ($1,$2,true,now(),now())', [actor, "buyer@example.com"]);
  });

  it("two creates at four owned searches give one search_cap", async () => {
    for (let i = 0; i < 4; i++) expect(await createSearch(actor, `Search ${i}`)).toMatchObject({ ok: true });
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || $1,0))", [actor]);
    const first = createSearch(actor, "Fifth from tab one");
    const second = createSearch(actor, "Fifth from tab two");
    try { await twoWaiters(); } finally { await blocker.query("commit"); }
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.filter(r => r.ok)).toHaveLength(1);
    expect(outcomes.filter(r => !r.ok)).toEqual([{ ok: false, code: "search_cap" }]);
    expect((await admin.query("select count(*)::int as n from searches where owner_user_id=$1", [actor])).rows[0].n).toBe(5);
    expect((await admin.query("select count(*)::int as n from plans")).rows[0].n).toBe(5);
  });

  it("invites in different searches serialize at the per-inviter daily limit", async () => {
    const a = await createSearch(actor, "Lake");
    const b = await createSearch(actor, "City");
    if (!a.ok || !b.ok) throw new Error("search fixture");
    // Revoked invitations still count, with no pending role capacity consumed.
    await admin.query(`insert into invitations (search_id,email,role,token_hash,invited_by_user_id,expires_at,revoked_at)
      select $1,'old-' || i || '@example.com','partner',md5(i::text),$2,now()+interval '1 day',now() from generate_series(1,19) i`, [a.searchId, actor]);
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(hashtext('invite-by'),hashtext($1))", [actor]);
    const first = inviteMember(actor, a.searchId, "pat@example.com", "partner");
    const second = inviteMember(actor, b.searchId, "rae@example.com", "realtor");
    try { await twoWaiters(); } finally { await blocker.query("commit"); }
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.filter(r => r.ok)).toHaveLength(1);
    expect(outcomes.filter(r => !r.ok)).toEqual([{ ok: false, code: "invite_rate" }]);
    expect(outcomes.find(r => r.ok)).toMatchObject({ ok: true, emailDelivered: true });
    expect(memory.sent).toHaveLength(1);
  });
});
