import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { isolatedDb, legacyAccept, seed } from "./fixtures";

let db: PGlite;
beforeAll(async () => {
  db = await isolatedDb();
}, 60000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(`truncate searches cascade`);
  await db.exec('delete from "user"');
});

describe("docs/specs/deal-model.md", () => {
  it("legacy writes survive the additive model and revoke only the affected user's deal access", async () => {
    expect(
      (await db.query(`select to_regclass('public.plans')::text as name`)).rows,
    ).toEqual([{ name: "plans" }]);
    const ids = await seed(db);
    // SQL shapes from a9b9f79 lib/homes/collaborate.ts and lib/members.ts.
    await db.query(
      `insert into votes (home_id,user_id,vote,voter_role) values ($1,$2,'yes','realtor') on conflict (home_id,user_id) do update set vote='maybe',voter_role='realtor',updated_at=now()`,
      [ids.home, ids.agent],
    );
    await db.query(
      `insert into comments (home_id,author_user_id,author_role,body) values ($1,$2,'realtor','Hello')`,
      [ids.home, ids.agent],
    );
    await db.query(
      `update homes set address_line='2 Main St',updated_at=now() where id=$1 and search_id=$2`,
      [ids.home, ids.search],
    );
    await db.query(`update memberships set removed_at=now() where id=$1`, [
      ids.member,
    ]);
    expect(
      (
        await db.query(
          `select user_id,removed_at is not null as removed from participants where deal_id=$1 order by user_id`,
          [ids.deal],
        )
      ).rows,
    ).toEqual(
      [
        { user_id: ids.agent, removed: true },
        { user_id: ids.other, removed: false },
      ].sort((a, b) => a.user_id.localeCompare(b.user_id)),
    );
    expect(
      (
        await db.query(`select assigned_user_id from steps where id=$1`, [
          ids.open,
        ])
      ).rows,
    ).toEqual([{ assigned_user_id: null }]);
    for (const [step, person] of [
      [ids.done, ids.agent],
      [ids.otherStep, ids.other],
      [ids.otherSearchStep, ids.agent],
    ]) {
      expect(
        (
          await db.query(`select assigned_user_id from steps where id=$1`, [
            step,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: person }]);
    }
    await legacyAccept(db, ids);
    expect(
      (
        await db.query(
          `select removed_at is not null as removed from participants where id=$1`,
          [ids.participant],
        )
      ).rows,
    ).toEqual([{ removed: true }]);
    await db.query(`delete from memberships where id=$1`, [ids.member2]);
    expect(
      (
        await db.query(
          `select legacy_membership_id,removed_at is not null as removed from participants where id=$1`,
          [ids.participant2],
        )
      ).rows,
    ).toEqual([{ legacy_membership_id: ids.member2, removed: true }]);
    await db.query(`delete from offer_intents where id=$1 and search_id=$2`, [
      ids.offer,
      ids.search,
    ]);
    await db.query(`delete from homes where id=$1 and search_id=$2`, [
      ids.home,
      ids.search,
    ]);
    expect(
      (
        await db.query(
          `select home_id,origin_offer_intent_id,home_snapshot->>'addressLine' as address from deals where id=$1`,
          [ids.deal],
        )
      ).rows,
    ).toEqual([
      { home_id: null, origin_offer_intent_id: null, address: "1 Main St" },
    ]);
    expect((await db.query(`select voter_role from votes`)).rows).toEqual([]); // legacy cascade still works
  });
  it.each([
    ["agent", "realtor"],
    ["lender", "family"],
    ["inspector", "partner"],
  ])(
    "contains body errors atomically and fresh %s invitation epochs fence stale participation",
    async (role, legacyRole) => {
      const ids = await seed(db);
      if (role !== "agent")
        await db.query(
          `update participants set role=$1,legacy_membership_id=null where id=$2`,
          [role, ids.participant],
        );
      // Force an error AFTER participant revocation, to prove the exception subtransaction rolls it back.
      await db.exec(`create function public.fail_step_update() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$;
      create trigger forced_failure before update on public.steps for each row execute function public.fail_step_update()`);
      try {
        await db.query(`update memberships set removed_at=now() where id=$1`, [
          ids.member,
        ]);
        expect(
          (
            await db.query(`select removed_at from participants where id=$1`, [
              ids.participant,
            ])
          ).rows,
        ).toEqual([{ removed_at: null }]);
        const accepted = await legacyAccept(db, ids, legacyRole);
        // 34b owns guards. Exercise their required independent null-safe epoch predicate as SQL here.
        const epoch = await db.query(
          `select p.legacy_invite_epoch, i.id as current_epoch,
        p.legacy_invite_epoch is not distinct from i.id as effective
        from participants p join deals d on d.id=p.deal_id join plans pl on pl.id=d.plan_id
        join "user" u on u.id=p.user_id
        left join lateral (select id from invitations where search_id=pl.search_id
          and email=lower(u.email) and accepted_at is not null order by accepted_at desc,id desc limit 1) i on true
        where p.id=$1`,
          [ids.participant],
        );
        expect(epoch.rows).toEqual([
          {
            legacy_invite_epoch: ids.invite,
            current_epoch: accepted,
            effective: false,
          },
        ]);
        expect(
          (
            await db.query(
              `select removed_at,role from memberships where id=$1`,
              [ids.member],
            )
          ).rows,
        ).toEqual([{ removed_at: null, role: legacyRole }]);
        expect(
          (
            await db.query(`select assigned_user_id from steps where id=$1`, [
              ids.open,
            ])
          ).rows,
        ).toEqual([{ assigned_user_id: ids.agent }]);
      } finally {
        await db.exec(
          `drop trigger forced_failure on public.steps; drop function public.fail_step_update()`,
        );
      }
    },
  );

  it("accepts a pending production invitation by INSERT and keeps legacy roles/read shapes intact", async () => {
    const ids = await seed(db);
    const invite = crypto.randomUUID();
    await db.query(
      `insert into invitations (id,search_id,email,role,token_hash,invited_by_user_id,expires_at) values ($1,$2,'outsider@example.com','realtor',$4,$3,now()+interval '14 days')`,
      [invite, ids.search, ids.buyer, invite],
    );
    await db.exec("begin");
    await db.query(
      `update invitations set accepted_at=now() where id=$1 and accepted_at is null and revoked_at is null and expires_at>now() returning id`,
      [invite],
    );
    await db.query(
      `insert into memberships (search_id,user_id,role) values ($1,$2,'realtor')`,
      [ids.search, ids.outsider],
    );
    await db.exec("commit");
    expect(
      (
        await db.query(
          `select m.role from memberships m join "user" u on u.id=m.user_id where m.search_id=$1 and m.user_id=$2 and m.removed_at is null`,
          [ids.search, ids.outsider],
        )
      ).rows,
    ).toEqual([{ role: "realtor" }]);
    expect(
      (
        await db.query(`select id from participants where user_id=$1`, [
          ids.outsider,
        ])
      ).rows,
    ).toEqual([]);
    for (const table of ["memberships", "invitations"]) {
      await expect(
        db.query(`update ${table} set role='agent' where search_id=$1`, [
          ids.search,
        ]),
      ).rejects.toMatchObject({ code: "23514" });
    }
    const planCount = (await db.query(`select count(*)::int as n from plans`))
      .rows;
    await db.query(`update memberships set created_at=now() where id=$1`, [
      ids.member,
    ]);
    expect(
      (
        await db.query(`select removed_at from participants where id=$1`, [
          ids.participant,
        ])
      ).rows,
    ).toEqual([{ removed_at: null }]);
    expect(
      (await db.query(`select count(*)::int as n from plans`)).rows,
    ).toEqual(planCount);
  });

  it("contains membership DELETE body failures and denies the orphaned agent through its membership join", async () => {
    const ids = await seed(db);
    await db.exec(`create function public.fail_participant_update() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$;
      create trigger forced_failure before update on public.participants for each row execute function public.fail_participant_update()`);
    try {
      await db.query(`delete from memberships where id=$1`, [ids.member]);
      expect(
        (await db.query(`select id from memberships where id=$1`, [ids.member]))
          .rows,
      ).toEqual([]);
      expect(
        (
          await db.query(
            `select removed_at,legacy_membership_id from participants where id=$1`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([{ removed_at: null, legacy_membership_id: ids.member }]);
      expect(
        (
          await db.query(
            `select p.id from participants p join deals d on d.id=p.deal_id join plans pl on pl.id=d.plan_id
        join memberships m on m.id=p.legacy_membership_id and m.user_id=p.user_id and m.search_id=pl.search_id
        where p.id=$1 and p.removed_at is null and m.removed_at is null and m.role='realtor'`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([]);
    } finally {
      await db.exec(
        `drop trigger forced_failure on public.participants; drop function public.fail_participant_update()`,
      );
    }
  });

  it("runs only AFTER UPDATE/DELETE ROW with a fixed search_path, and never on search INSERT", async () => {
    const trigger = await db.query(
      `select t.tgtype::int as type,p.proconfig,p.prosecdef from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgname='memberships_deal_access_revoke'`,
    );
    expect(trigger.rows).toEqual([
      {
        type: 25,
        proconfig: ["search_path=pg_catalog, public", "lock_timeout=2s"],
        prosecdef: false,
      },
    ]);
    expect(
      (
        await db.query(
          `select tgname from pg_trigger where tgrelid='searches'::regclass and not tgisinternal`,
        )
      ).rows,
    ).toEqual([]);
    await db.query(
      `insert into "user" (id,email,email_verified,created_at,updated_at) values ('legacy','legacy@example.com',true,now(),now())`,
    );
    const {
      rows: [search],
    } = await db.query<{ id: string }>(
      `insert into searches (owner_user_id,name) values ('legacy','Empty') returning id`,
    );
    await db.query(
      `insert into memberships (search_id,user_id,role) values ($1,'legacy','buyer')`,
      [search.id],
    );
    await db.query(
      `update memberships set removed_at=now() where search_id=$1`,
      [search.id],
    );
    expect((await db.query(`select * from plans`)).rows).toEqual([]);
  });

  it.each(["role", "identity", "restoration"])(
    "revokes on %s changes and retains other scopes",
    async (change) => {
      const ids = await seed(db);
      if (change === "role")
        await db.query(`update memberships set role='family' where id=$1`, [
          ids.member,
        ]);
      if (change === "identity")
        await db.query(
          `update memberships set search_id=$1,user_id=$2 where id=$3`,
          [ids.search2, ids.other, ids.member],
        );
      if (change === "restoration") {
        // Simulate a stale participant surviving removal; restoration itself must revoke it.
        await db.query(`update memberships set removed_at=now() where id=$1`, [
          ids.member,
        ]);
        await db.query(`update participants set removed_at=null where id=$1`, [
          ids.participant,
        ]);
        await db.query(`update memberships set removed_at=null where id=$1`, [
          ids.member,
        ]);
      }
      expect(
        (
          await db.query(
            `select removed_at is not null as removed from participants where id=$1`,
            [ids.participant],
          )
        ).rows,
      ).toEqual([{ removed: true }]);
      expect(
        (
          await db.query(`select assigned_user_id from steps where id=$1`, [
            ids.otherStep,
          ])
        ).rows,
      ).toEqual([{ assigned_user_id: ids.other }]);
    },
  );
});
