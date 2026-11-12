import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { isolatedDb, legacyAccept, seed } from "./fixtures";

let db: PGlite;
beforeAll(async () => { db = await isolatedDb(); }, 60000);
afterAll(async () => { await db?.close(); });

describe("docs/specs/deal-model.md", () => {
  it("legacy writes survive the additive model and revoke only the affected user's deal access", async () => {
    expect((await db.query(`select to_regclass('public.plans')::text as name`)).rows).toEqual([{ name: "plans" }]);
    const ids = await seed(db);
    // SQL shapes from a9b9f79 lib/homes/collaborate.ts and lib/members.ts.
    await db.query(`insert into votes (home_id,user_id,vote,voter_role) values ($1,$2,'yes','realtor') on conflict (home_id,user_id) do update set vote='maybe',voter_role='realtor',updated_at=now()`, [ids.home,ids.agent]);
    await db.query(`insert into comments (home_id,author_user_id,author_role,body) values ($1,$2,'realtor','Hello')`, [ids.home,ids.agent]);
    await db.query(`update homes set address_line='2 Main St',updated_at=now() where id=$1 and search_id=$2`, [ids.home,ids.search]);
    await db.query(`update memberships set removed_at=now() where id=$1`, [ids.member]);
    expect((await db.query(`select user_id,removed_at is not null as removed from participants where deal_id=$1 order by user_id`, [ids.deal])).rows).toEqual([
      { user_id:ids.agent,removed:true }, { user_id:ids.other,removed:false },
    ].sort((a,b)=>a.user_id.localeCompare(b.user_id)));
    expect((await db.query(`select assigned_user_id from steps where id=$1`, [ids.open])).rows).toEqual([{assigned_user_id:null}]);
    for (const [step,person] of [[ids.done,ids.agent],[ids.otherStep,ids.other],[ids.otherSearchStep,ids.agent]]) {
      expect((await db.query(`select assigned_user_id from steps where id=$1`, [step])).rows).toEqual([{assigned_user_id:person}]);
    }
    await legacyAccept(db,ids);
    expect((await db.query(`select removed_at is not null as removed from participants where id=$1`, [ids.participant])).rows).toEqual([{removed:true}]);
    await db.query(`delete from memberships where id=$1`, [ids.member2]);
    expect((await db.query(`select legacy_membership_id,removed_at is not null as removed from participants where id=$1`, [ids.participant2])).rows).toEqual([{legacy_membership_id:null,removed:true}]);
    await db.query(`delete from offer_intents where id=$1 and search_id=$2`, [ids.offer,ids.search]);
    await db.query(`delete from homes where id=$1 and search_id=$2`, [ids.home,ids.search]);
    expect((await db.query(`select home_id,origin_offer_intent_id,home_snapshot->>'addressLine' as address from deals where id=$1`, [ids.deal])).rows).toEqual([{home_id:null,origin_offer_intent_id:null,address:"1 Main St"}]);
    expect((await db.query(`select voter_role from votes`)).rows).toEqual([]); // legacy cascade still works
  });
});
