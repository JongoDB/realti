import { localNodeEnv } from "../helpers/local-node-env.mjs";
// Opt-in proof beyond PGlite's single-session execution:
// RLT103_POSTGRES=1 npx vitest run tests/deals/concurrency.pg.test.ts
// Creates/destroys its OWN Unix-socket-only cluster; never reads DATABASE_URL.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { createDeal, enrollAgent, enrollFromVerifiedInvite } from "../../lib/deals/commands";
import { requireDealAccess, requirePlanAccess, requireStepAccess, requireDocumentAccess } from "../../lib/authz";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "./fixtures";
import { applyDealSchema } from "../../scripts/apply-deal-schema";
import {
  rollbackDealMembershipTrigger,
  rollbackSql,
} from "../../scripts/rollback-deal-membership-trigger";
import {
  migrationSql,
  triggerMigration,
} from "../../scripts/deal-schema-support";

const enabled = process.env.RLT103_POSTGRES === "1";
let dir: string;
let admin: Client;
let legacy: Client;
let domain: Client;
let ids: Record<string, string>;
let commandPool: Pool;
const connect = async () => {
  const db = new Client({
    host: dir,
    port: 54342,
    user: "rlt103_local",
    database: "postgres",
    connectionTimeoutMillis: 3000,
  });
  await db.connect();
  await db.query(`set statement_timeout='5s'`);
  return db;
};
async function blocked(pid: number) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const { rows } = await admin.query(
      `select wait_event_type from pg_stat_activity where pid=$1`,
      [pid],
    );
    if (rows[0]?.wait_event_type === "Lock") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Expected a real inter-session lock wait");
}
async function begin(db: Client) {
  await db.query("begin");
  return (await db.query(`select pg_backend_pid() as pid`)).rows[0]
    .pid as number;
}
async function lockPlan(db: Client) {
  await db.query(`select id from plans where id=$1 for update`, [ids.plan]);
  await db.query(`select id from deals where id=$1 for update`, [ids.deal]);
}

describe.skipIf(!enabled)(
  "docs/specs/deal-model.md: isolated PostgreSQL concurrency",
  () => {
    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), "rlt103-pg-"));
      execFileSync(
        "initdb",
        [
          "-D",
          join(dir, "data"),
          "-U",
          "rlt103_local",
          "--auth=trust",
          "--no-locale",
        ],
        { stdio: "pipe" },
      );
      execFileSync(
        "pg_ctl",
        [
          "-D",
          join(dir, "data"),
          "-l",
          join(dir, "postgres.log"),
          "-o",
          `-h '' -k ${dir} -p 54342`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      admin = await connect();
      legacy = await connect();
      domain = await connect();
      commandPool = new Pool({ host: dir, port: 54342, user: "rlt103_local", database: "postgres", max: 4, application_name: "rlt34b-commands", statement_timeout: 5000 });
      for (const name of readdirSync("drizzle")
        .filter((n) => /^\d{4}_.*\.sql$/.test(n))
        .sort()) {
        await admin.query(readFileSync(join("drizzle", name), "utf8"));
      }
    }, 60000);
    afterAll(async () => {
      setTestDb(null);
      await commandPool?.end();
      await Promise.allSettled([legacy?.end(), domain?.end(), admin?.end()]);
      if (dir) {
        try {
          execFileSync(
            "pg_ctl",
            ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"],
            { stdio: "pipe" },
          );
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    });
    beforeEach(async () => {
      await legacy.query("rollback");
      await domain.query("rollback");
      await admin.query(`truncate searches cascade`);
      await admin.query('delete from "user"');
      ids = await seed(admin);
    });

    it("runs concurrent createDeal commands with exactly one winner", async () => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer')`, [ids.search, ids.buyer]);
      await admin.query(`update deals set status='terminated', terminated_on='2026-11-02' where id=$1`, [ids.deal]);
      const results = await Promise.all([1, 2].map(() => createDeal(ids.buyer, ids.search, { homeId: ids.home, effectiveOn: "2026-11-03" })));
      expect(results.filter(r => r.ok)).toHaveLength(1);
      expect(results.filter(r => !r.ok)).toEqual([{ ok: false, code: "deal_open_exists" }]);
    });

    it("holds the agent membership before Plan so a concurrent legacy DELETE revokes the newly enrolled participant", async () => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer')`, [ids.search, ids.buyer]);
      await admin.query(`update participants set removed_at=now() where id=$1`, [ids.participant]);
      const holder = await connect();
      await begin(holder);
      await lockPlan(holder);
      const enrollment = enrollAgent(ids.buyer, ids.search, ids.deal, ids.agent);
      const deadline = Date.now() + 3000;
      let waiting = false;
      while (Date.now() < deadline) {
        const result = await admin.query(`select pid from pg_stat_activity where application_name='rlt34b-commands' and wait_event_type='Lock'`);
        if (result.rows.length) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      const pid = await begin(legacy);
      const deletion = legacy.query(`delete from memberships where id=$1`, [ids.member]);
      await blocked(pid);
      await holder.query("commit");
      await holder.end();
      const enrolled = await enrollment;
      expect(enrolled).toMatchObject({ ok: true });
      await deletion;
      await legacy.query("commit");
      expect(await requireDealAccess(ids.agent, ids.search, ids.deal)).toEqual({ ok: false, code: "not_found" });
      expect((await admin.query(`select assigned_user_id from steps where id=$1`, [ids.otherStep])).rows).toEqual([{ assigned_user_id: ids.other }]);
    });

    it.each(["home", "offer"])("an old-code %s DELETE never deadlocks against a successive createDeal", async resource => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer')`, [ids.search, ids.buyer]);
      await admin.query(`update deals set status='terminated', terminated_on='2026-11-02' where id=$1`, [ids.deal]);
      await begin(legacy);
      if (resource === "home") await legacy.query(`select id from homes where id=$1 for update`, [ids.home]);
      else await legacy.query(`select id from offer_intents where id=$1 for update`, [ids.offer]);
      const creation = createDeal(ids.buyer, ids.search, { homeId: ids.home, effectiveOn: "2026-11-03", originOfferIntentId: ids.offer }).then(result => ({ result }), error => ({ error }));
      // Observe the blocked command before allowing the legacy cascade to touch the old Deal.
      const deadline = Date.now() + 3000;
      let waiting = false;
      while (Date.now() < deadline) {
        const { rows } = await admin.query(`select pid from pg_stat_activity where application_name='rlt34b-commands' and wait_event_type='Lock'`);
        if (rows.length) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      let deletionError: unknown;
      try {
        if (resource === "home") await legacy.query(`delete from homes where id=$1`, [ids.home]);
        else await legacy.query(`delete from offer_intents where id=$1`, [ids.offer]);
        await legacy.query("commit");
      } catch (error) { deletionError = error; await legacy.query("rollback"); }
      const outcome = await creation;
      expect(outcome).not.toHaveProperty("error");
      const result = "result" in outcome ? outcome.result : null;
      expect(deletionError).toBeUndefined();
      expect(result).toEqual({ ok: false, code: "not_found" });
    });

    it("rejects unauthorized createDeal before waiting on legacy membership locks", async () => {
      setTestDb(drizzle(commandPool, { schema }));
      await begin(legacy);
      await legacy.query(`select id from memberships where id=$1 for update`, [ids.member]);
      try {
        const started = Date.now();
        const result = await createDeal(ids.outsider, ids.search, { homeId: ids.home, effectiveOn: "2026-11-03" });
        expect(result).toEqual({ ok: false, code: "not_found" });
        expect(Date.now() - started).toBeLessThan(1000);
      } finally { await legacy.query("rollback"); }
    });

    it.each(["partner", "outsider"])("rejects an unauthorized %s enrollAgent request before waiting on the target membership", async actor => {
      setTestDb(drizzle(commandPool, { schema }));
      const caller = actor === "partner" ? crypto.randomUUID() : ids.outsider;
      if (actor === "partner") {
        await admin.query(`insert into "user" (id,email,email_verified,created_at,updated_at) values ($1,'partner-lock@example.com',true,now(),now())`, [caller]);
        await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'partner')`, [ids.search, caller]);
      }
      await begin(legacy);
      await legacy.query(`select id from memberships where id=$1 for update`, [ids.member]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const request = enrollAgent(caller, ids.search, ids.deal, ids.agent);
      let first: unknown;
      try { first = await Promise.race([request, new Promise(resolve => { timer = setTimeout(() => resolve("blocked on target membership"), 300); })]); }
      finally { clearTimeout(timer); await legacy.query("rollback"); }
      await request;
      expect(first).toEqual({ ok: false, code: actor === "partner" ? "forbidden" : "not_found" });
    });

    it.each(["Plan", "Deal", "Step", "Document"])("a healthy %s guard reads through locked new-table rows", async resource => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer')`, [ids.search, ids.buyer]);
      await begin(legacy);
      await lockPlan(legacy);
      await legacy.query(`select id from participants where deal_id=$1 for update`, [ids.deal]);
      const request = resource === "Plan" ? requirePlanAccess(ids.buyer, ids.search)
        : resource === "Deal" ? requireDealAccess(ids.agent, ids.search, ids.deal)
        : resource === "Step" ? requireStepAccess(ids.agent, ids.search, ids.open, "read")
        : requireDocumentAccess(ids.agent, ids.search, ids.document, "read");
      let timer: ReturnType<typeof setTimeout> | undefined;
      let first: unknown;
      try { first = await Promise.race([request, new Promise(resolve => { timer = setTimeout(() => resolve("blocked on a row lock"), 300); })]); }
      finally { clearTimeout(timer); await legacy.query("rollback"); }
      await request;
      expect(first).toMatchObject({ ok: true });
    });

    it("batches participant membership and epoch reads without issuing locking queries", async () => {
      for (let i = 0; i < 8; i++) {
        const id = crypto.randomUUID();
        await admin.query(`insert into "user" (id,email,email_verified,created_at,updated_at) values ($1,$2,true,now(),now())`, [id, `batch${i}@example.com`]);
        await admin.query(`insert into participants (deal_id,user_id,role,invited_by_user_id) values ($1,$2,'lender',$3)`, [ids.deal, id, ids.buyer]);
      }
      const queries: string[] = [];
      setTestDb(drizzle(commandPool, { schema, logger: { logQuery(query) { queries.push(query); } } }));
      expect(await requireDealAccess(ids.agent, ids.search, ids.deal)).toMatchObject({ ok: true });
      expect(queries.some(q => /for update|for key share|insert into|update "participants"/i.test(q))).toBe(false);
      expect(queries.length).toBeLessThanOrEqual(8);
    });

    it("timestamps a fresh non-agent enrollment after a removal that committed while enrollment waited", async () => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer'),($1,$3,'family')`, [ids.search, ids.buyer, ids.outsider]);
      await begin(legacy);
      await lockPlan(legacy);
      const enrollment = enrollFromVerifiedInvite(ids.outsider, ids.search, { invitedByUserId: ids.buyer, dealId: ids.deal, role: "lender" });
      const deadline = Date.now() + 3000;
      let waiting = false;
      while (Date.now() < deadline) {
        const result = await admin.query(`select pid from pg_stat_activity where application_name='rlt34b-commands' and wait_event_type='Lock'`);
        if (result.rows.length) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await legacy.query(`update memberships set removed_at=clock_timestamp() where search_id=$1 and user_id=$2`, [ids.search, ids.outsider]);
      await legacy.query("commit");
      expect(await enrollment).toMatchObject({ ok: true });
      expect(await requireDealAccess(ids.outsider, ids.search, ids.deal)).toMatchObject({ ok: true, role: "lender" });
    });

    it("fences the reproduced stale lender on native PostgreSQL while repair is forced to fail", async () => {
      setTestDb(drizzle(commandPool, { schema }));
      await admin.query(`insert into memberships (search_id,user_id,role) values ($1,$2,'buyer')`, [ids.search, ids.buyer]);
      // Legacy buggy enrollment accepted an active realtor as a deal-only professional.
      await admin.query(`update participants set role='lender',legacy_membership_id=null where id=$1`, [ids.participant]);
      await admin.query(`create function public.fail_native_nonagent() returns trigger language plpgsql as $$ begin raise exception 'forced revocation failure'; end $$`);
      await admin.query(`create trigger fail_native_nonagent before update on participants for each row execute function public.fail_native_nonagent()`);
      try {
        await legacy.query(`update memberships set removed_at=clock_timestamp() where id=$1`, [ids.member]);
        expect(await requireDealAccess(ids.agent, ids.search, ids.deal)).toEqual({ ok: false, code: "not_found" });
        expect((await admin.query(`select removed_at from participants where id=$1`, [ids.participant])).rows).toEqual([{ removed_at: null }]);
        expect(await requireDealAccess(ids.agent, ids.search2, ids.deal2)).toMatchObject({ ok: true });
      } finally {
        await admin.query(`drop trigger fail_native_nonagent on participants`);
        await admin.query(`drop function public.fail_native_nonagent()`);
      }
      const fresh = await enrollFromVerifiedInvite(ids.agent, ids.search, { invitedByUserId: ids.buyer, dealId: ids.deal, role: "lender" });
      expect(fresh).toMatchObject({ ok: true });
      expect(fresh.ok && fresh.participantId).not.toBe(ids.participant);
      expect(await requireDealAccess(ids.agent, ids.search, ids.deal)).toMatchObject({ ok: true, role: "lender" });
    });

    it("validates installed definitions against real PostgreSQL catalogs without replaying DDL", async () => {
      expect(await applyDealSchema(admin, true)).toEqual({
        tablesApplied: false,
        triggerApplied: false,
      });
    });

    it("CLI apply through a symlink prints only the resolved local target before work", async () => {
      const link = join(dir, "backfill-via-link.ts");
      const target = new URL(
        "postgresql://rlt103_local:never-log-this-password@localhost/postgres",
      );
      target.searchParams.set("host", dir);
      target.searchParams.set("port", "54342");
      symlinkSync(resolve("scripts/backfill-plans.ts"), link);
      try {
        const output = execFileSync(process.execPath, [link, "--apply"], {
          encoding: "utf8",
          env: localNodeEnv({ ...process.env, FORCE_COLOR: "0", DATABASE_URL: target.href }),
        });
        expect(output).toContain(
          `Target host: ${JSON.stringify(dir)}; database: "postgres"`,
        );
        expect(output).toContain("inserted: 0");
        expect(output.indexOf("Target host:")).toBeLessThan(
          output.indexOf("inserted:"),
        );
        expect(output).not.toContain("never-log-this-password");
        expect(output).not.toContain("postgresql://");
      } finally {
        rmSync(link, { force: true });
      }
    });

    it("two legacy writers removing A and accepting B on the same search both commit", async () => {
      await admin.query(`update memberships set removed_at=now() where id=$1`, [
        ids.member2,
      ]);
      const invitation = crypto.randomUUID();
      await admin.query(
        `insert into invitations (id,search_id,email,role,token_hash,invited_by_user_id,expires_at) values ($1,$2,'other@example.com','realtor',$3,$4,now()+interval '14 days')`,
        [invitation, ids.search, invitation, ids.buyer],
      );
      await begin(legacy);
      await legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      const pid = await begin(domain);
      await domain.query(
        `select pg_advisory_xact_lock(hashtext('accept-invite'),hashtext($1))`,
        [invitation],
      );
      expect(
        (
          await domain.query(
            `update invitations set accepted_at=now() where id=$1 and accepted_at is null and revoked_at is null and expires_at>now() returning id`,
            [invitation],
          )
        ).rows,
      ).toEqual([{ id: invitation }]);
      const acceptance = domain.query(
        `update memberships set removed_at=null,role='realtor' where id=$1`,
        [ids.member2],
      );
      await blocked(pid);
      await legacy.query("commit");
      await acceptance;
      await domain.query("commit");
      expect(
        (
          await admin.query(
            `select removed_at is not null as removed from memberships where id=$1`,
            [ids.member],
          )
        ).rows,
      ).toEqual([{ removed: true }]);
      expect(
        (
          await admin.query(
            `select removed_at,role from memberships where id=$1`,
            [ids.member2],
          )
        ).rows,
      ).toEqual([{ removed_at: null, role: "realtor" }]);
      expect(
        (
          await admin.query(
            `select accepted_at is not null as accepted from invitations where id=$1`,
            [invitation],
          )
        ).rows,
      ).toEqual([{ accepted: true }]);
      expect(
        (
          await admin.query(
            `select id from participants where deal_id=$1 and removed_at is null`,
            [ids.deal],
          )
        ).rows,
      ).toEqual([]);
      expect(
        (
          await admin.query(`select assigned_user_id from steps where id=$1`, [
            ids.otherSearchStep,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: ids.agent }]);
    });

    it.each(["function only", "modified function"])(
      "apply refuses %s; emergency rollback repairs it without losing data",
      async (state) => {
        try {
          if (state === "function only")
            await admin.query(
              `drop trigger memberships_deal_access_revoke on public.memberships`,
            );
          else
            await admin.query(
              `alter function public.revoke_membership_deal_access() set lock_timeout='30s'`,
            );
          await expect(applyDealSchema(admin, true)).rejects.toThrow(
            /unexpected/i,
          );
          expect(await rollbackDealMembershipTrigger(admin, true)).toEqual({
            triggerRemoved: true,
          });
          expect(
            (
              await admin.query(
                `select oid from pg_proc where proname='revoke_membership_deal_access'`,
              )
            ).rows,
          ).toEqual([]);
          expect(await applyDealSchema(admin, true)).toEqual({
            tablesApplied: false,
            triggerApplied: true,
          });
          expect(
            (
              await admin.query(`select id from participants where id=$1`, [
                ids.participant,
              ])
            ).rows,
          ).toEqual([{ id: ids.participant }]);
        } finally {
          await admin.query(rollbackSql.join(";"));
          await admin.query(migrationSql(triggerMigration));
        }
      },
    );

    it("warns on new-table permission failure while a legacy role still commits removal", async () => {
      const role = "rlt103_legacy_writer";
      const warnings: string[] = [];
      const notice = (event: { message?: string }) => {
        if (event.message) warnings.push(event.message);
      };
      legacy.on("notice", notice);
      await admin.query(`create role ${role}`);
      await admin.query(`grant select,update on public.memberships to ${role}`);
      await begin(legacy);
      try {
        await legacy.query(`set local role ${role}`);
        await legacy.query(
          `update memberships set removed_at=now() where id=$1`,
          [ids.member],
        );
        await legacy.query("commit");
        expect(warnings).toContainEqual(
          expect.stringContaining("sqlstate=42501"),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining("permission denied for table plans"),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining(`membership_id=${ids.member}`),
        );
        expect(readFileSync(join(dir, "postgres.log"), "utf8")).toContain(
          `membership_id=${ids.member}`,
        );
        expect(
          (
            await admin.query(
              `select removed_at is not null as removed from memberships where id=$1`,
              [ids.member],
            )
          ).rows,
        ).toEqual([{ removed: true }]);
      } finally {
        legacy.off("notice", notice);
        await legacy.query("rollback");
        await admin.query(
          `revoke select,update on public.memberships from ${role}`,
        );
        await admin.query(`drop role ${role}`);
      }
    });

    it("serializes removal behind assignment, revokes afterward, and preserves another user's assignment", async () => {
      await begin(domain);
      await lockPlan(domain);
      await domain.query(`select id from participants where id=$1 for update`, [
        ids.participant,
      ]);
      const pid = await begin(legacy);
      const removal = legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      await blocked(pid);
      await domain.query(`update steps set assigned_user_id=$1 where id=$2`, [
        ids.agent,
        ids.open,
      ]);
      await domain.query("commit");
      await removal;
      await legacy.query("commit");
      expect(
        (
          await admin.query(`select assigned_user_id from steps where id=$1`, [
            ids.open,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: null }]);
      expect(
        (
          await admin.query(`select assigned_user_id from steps where id=$1`, [
            ids.otherStep,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: ids.other }]);
      expect(
        (
          await admin.query(
            `select removed_at is not null as removed from participants where id=$1`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([{ removed: true }]);
    });

    it("assignment after removal sees revoked participation and cannot restore the old assignment", async () => {
      await begin(legacy);
      await legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      const pid = await begin(domain);
      const lock = lockPlan(domain);
      await blocked(pid);
      await legacy.query("commit");
      await lock;
      expect(
        (
          await domain.query(
            `select id from participants where id=$1 and removed_at is null`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([]);
      await domain.query("commit");
      expect(
        (
          await admin.query(`select assigned_user_id from steps where id=$1`, [
            ids.open,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: null }]);
    });

    it.each(["enrollment first", "DELETE first"])(
      "membership DELETE / agent enrollment does not deadlock: %s",
      async (order) => {
        await admin.query(
          `update participants set removed_at=now() where id=$1`,
          [ids.participant],
        );
        if (order === "enrollment first") {
          await begin(domain);
          await domain.query(
            `select id from memberships where id=$1 for key share`,
            [ids.member],
          );
          await lockPlan(domain);
          const pid = await begin(legacy);
          const deletion = legacy.query(`delete from memberships where id=$1`, [
            ids.member,
          ]);
          await blocked(pid);
          // Revalidate under Plan lock, then insert. FK must introduce no membership lock inversion.
          const { rows } = await domain.query(
            `select id from memberships where id=$1 and removed_at is null and role='realtor'`,
            [ids.member],
          );
          expect(rows).toHaveLength(1);
          await domain.query(
            `insert into participants (deal_id,user_id,role,legacy_membership_id,legacy_invite_epoch) values ($1,$2,'agent',$3,$4)`,
            [ids.deal, ids.agent, ids.member, ids.invite],
          );
          await domain.query("commit");
          await deletion;
          await legacy.query("commit");
        } else {
          await begin(legacy);
          await legacy.query(`delete from memberships where id=$1`, [
            ids.member,
          ]);
          const pid = await begin(domain);
          const membership = domain.query(
            `select id from memberships where id=$1 for key share`,
            [ids.member],
          );
          await blocked(pid);
          await legacy.query("commit");
          expect((await membership).rows).toEqual([]);
          await domain.query("commit");
        }
        expect(
          (
            await admin.query(
              `select id from participants where user_id=$1 and deal_id=$2 and removed_at is null`,
              [ids.agent, ids.deal],
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await admin.query(
              `select assigned_user_id from steps where id=$1`,
              [ids.otherStep],
            )
          ).rows,
        ).toEqual([{ assigned_user_id: ids.other }]);
      },
    );

    it("locks Plan before Deal and never waits for another user's Participant", async () => {
      await begin(domain);
      await domain.query(`select id from deals where id=$1 for update`, [
        ids.deal,
      ]);
      const pid = await begin(legacy);
      const removal = legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      await blocked(pid);
      await admin.query("begin");
      await expect(
        admin.query(`select id from plans where id=$1 for update nowait`, [
          ids.plan,
        ]),
      ).rejects.toMatchObject({ code: "55P03" });
      await admin.query("rollback");
      await domain.query("commit");
      await removal;
      await legacy.query("commit");
      await begin(domain);
      await domain.query(`select id from participants where id=$1 for update`, [
        ids.participant2,
      ]);
      await begin(legacy);
      await legacy.query(`set local lock_timeout='100ms'`);
      await legacy.query(
        `update memberships set removed_at=null,role='family' where id=$1`,
        [ids.member],
      );
      await legacy.query("commit");
      await domain.query("commit");
      expect(
        (
          await admin.query(
            `select removed_at is not null as removed from participants where id=$1`,
            [ids.participant2],
          )
        ).rows,
      ).toEqual([{ removed: false }]);
    });

    it("locks both changed identifier scopes in Plan id order before touching either Deal", async () => {
      const sorted = [ids.plan, ids.plan2].sort();
      await begin(domain);
      await domain.query(`select id from plans where id=$1 for update`, [
        sorted[1],
      ]);
      const pid = await begin(legacy);
      const changed = legacy.query(
        `update memberships set search_id=$1,user_id=$2 where id=$3`,
        [ids.search2, ids.other, ids.member],
      );
      await blocked(pid);
      await admin.query("begin");
      await expect(
        admin.query(`select id from plans where id=$1 for update nowait`, [
          sorted[0],
        ]),
      ).rejects.toMatchObject({ code: "55P03" });
      await admin.query("rollback");
      // Both Deals are still free while the trigger is waiting for the second Plan.
      await admin.query("begin");
      await admin.query(`select id from deals order by id for update nowait`);
      await admin.query("rollback");
      await domain.query("commit");
      await changed;
      await legacy.query("commit");
    });

    it("legacy membership DELETE commits under contention and its orphaned agent fails the membership guard join", async () => {
      await begin(domain);
      await lockPlan(domain);
      await domain.query(`select id from participants where id=$1 for update`, [
        ids.participant,
      ]);
      await begin(legacy);
      await legacy.query(`set local lock_timeout='100ms'`);
      try {
        // Spec: new-table lock/timeouts must never abort a legacy membership write.
        await legacy.query(`delete from memberships where id=$1`, [ids.member]);
        await legacy.query("commit");
      } finally {
        await legacy.query("rollback");
        await domain.query("rollback");
      }
      expect(
        (
          await admin.query(`select id from memberships where id=$1`, [
            ids.member,
          ])
        ).rows,
      ).toEqual([]);
      expect(
        (
          await admin.query(
            `select legacy_membership_id,removed_at from participants where id=$1`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([{ legacy_membership_id: ids.member, removed_at: null }]);
      // RLT-34b owns the guard; prove its specified authoritative membership predicate.
      expect(
        (
          await admin.query(
            `select p.id from participants p join deals d on d.id=p.deal_id join plans pl on pl.id=d.plan_id
        join memberships m on m.id=p.legacy_membership_id and m.user_id=p.user_id and m.search_id=pl.search_id
        where p.id=$1 and p.removed_at is null and m.removed_at is null and m.role='realtor'`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([]);
    });

    it("search deletion waits for locked new rows then cascades the entire Plan atomically", async () => {
      await begin(domain);
      await lockPlan(domain);
      await domain.query(`select id from participants where id=$1 for update`, [
        ids.participant,
      ]);
      const pid = await begin(legacy);
      const deletion = legacy.query(`delete from searches where id=$1`, [
        ids.search,
      ]);
      await blocked(pid);
      await domain.query("commit");
      await deletion;
      await legacy.query("commit");
      for (const [table, key] of [
        ["plans", ids.plan],
        ["deals", ids.deal],
        ["participants", ids.participant],
        ["steps", ids.open],
        ["documents", ids.document],
      ]) {
        expect(
          (await admin.query(`select id from ${table} where id=$1`, [key]))
            .rows,
        ).toEqual([]);
      }
      expect(
        (await admin.query(`select document_id from document_grants`)).rows,
      ).toEqual([]);
      expect(
        (await admin.query(`select id from plans where id=$1`, [ids.plan2]))
          .rows,
      ).toEqual([{ id: ids.plan2 }]);
    });

    it("bounds its own lock wait without session lock_timeout and warns before committing the legacy write", async () => {
      expect((await legacy.query("show lock_timeout")).rows).toEqual([
        { lock_timeout: "0" },
      ]);
      const warnings: string[] = [];
      const notice = (event: { message?: string }) => {
        if (event.message) warnings.push(event.message);
      };
      legacy.on("notice", notice);
      await begin(domain);
      await lockPlan(domain);
      await begin(legacy);
      try {
        await legacy.query(
          `update memberships set removed_at=now() where id=$1`,
          [ids.member],
        );
        await legacy.query("commit");
        expect(warnings).toContainEqual(
          expect.stringContaining("sqlstate=55P03"),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining("canceling statement due to lock timeout"),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining(`membership_id=${ids.member}`),
        );
        expect(
          (
            await admin.query(
              `select removed_at is not null as removed from memberships where id=$1`,
              [ids.member],
            )
          ).rows,
        ).toEqual([{ removed: true }]);
        expect((await legacy.query("show lock_timeout")).rows).toEqual([
          { lock_timeout: "0" },
        ]);
      } finally {
        legacy.off("notice", notice);
        await legacy.query("rollback");
        await domain.query("rollback");
      }
    });

    it("contains statement timeout separately from lock timeout and emits its original SQLSTATE", async () => {
      const warnings: string[] = [];
      const notice = (event: { message?: string }) => {
        if (event.message) warnings.push(event.message);
      };
      legacy.on("notice", notice);
      await begin(domain);
      await lockPlan(domain);
      await begin(legacy);
      await legacy.query(`set local statement_timeout='100ms'`);
      try {
        await legacy.query(
          `update memberships set removed_at=now() where id=$1`,
          [ids.member],
        );
        await legacy.query("commit");
        expect(warnings).toContainEqual(
          expect.stringContaining("sqlstate=57014"),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining(
            "canceling statement due to statement timeout",
          ),
        );
        expect(warnings).toContainEqual(
          expect.stringContaining(`membership_id=${ids.member}`),
        );
        expect(
          (
            await admin.query(
              `select removed_at is not null as removed from memberships where id=$1`,
              [ids.member],
            )
          ).rows,
        ).toEqual([{ removed: true }]);
      } finally {
        legacy.off("notice", notice);
        await legacy.query("rollback");
        await domain.query("rollback");
      }
    });

    it("contains a Plan lock timeout without aborting the legacy transaction", async () => {
      await begin(domain);
      await lockPlan(domain);
      await begin(legacy);
      await legacy.query(`set local lock_timeout='100ms'`);
      await legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      await legacy.query("commit");
      await domain.query("commit");
      expect(
        (
          await admin.query(
            `select removed_at is not null as removed from memberships where id=$1`,
            [ids.member],
          )
        ).rows,
      ).toEqual([{ removed: true }]);
      expect(
        (
          await admin.query(`select removed_at from participants where id=$1`, [
            ids.participant,
          ])
        ).rows,
      ).toEqual([{ removed_at: null }]);
    });

    it("contains query cancellation in the trigger and commits the old write", async () => {
      await begin(domain);
      await lockPlan(domain);
      const pid = await begin(legacy);
      const removal = legacy.query(
        `update memberships set removed_at=now() where id=$1`,
        [ids.member],
      );
      await blocked(pid);
      await admin.query(`select pg_cancel_backend($1)`, [pid]);
      await removal;
      await legacy.query("commit");
      await domain.query("commit");
      expect(
        (
          await admin.query(
            `select removed_at is not null as removed from memberships where id=$1`,
            [ids.member],
          )
        ).rows,
      ).toEqual([{ removed: true }]);
    });
  },
);
