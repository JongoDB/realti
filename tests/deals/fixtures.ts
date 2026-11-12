import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

export async function isolatedDb() {
  const db = new PGlite();
  await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
  return db;
}

export interface SqlDb {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

export async function seed(db: SqlDb) {
  const ids = Object.fromEntries(
    [
      "buyer",
      "agent",
      "other",
      "outsider",
      "search",
      "search2",
      "plan",
      "plan2",
      "home",
      "offer",
      "deal",
      "deal2",
      "member",
      "member2",
      "member3",
      "participant",
      "participant2",
      "participant3",
      "open",
      "done",
      "otherStep",
      "otherSearchStep",
      "document",
      "attachmentStep",
      "invite",
    ].map((key) => [key, crypto.randomUUID()]),
  );
  for (const key of ["buyer", "agent", "other", "outsider"]) {
    await db.query(
      `insert into "user" (id, email, email_verified, created_at, updated_at) values ($1, $2, true, now(), now())`,
      [ids[key], `${key}@example.com`],
    );
  }
  // Legacy INSERT shapes: no new columns and no new-table work on search creation.
  await db.query(
    `insert into searches (id, owner_user_id, name, created_at) values ($1,$2,'Home', '2025-01-02T03:04:05Z'), ($3,$4,'Elsewhere',now())`,
    [ids.search, ids.buyer, ids.search2, ids.outsider],
  );
  await db.query(
    `insert into memberships (id,search_id,user_id,role) values ($1,$2,$3,'realtor'), ($4,$2,$5,'realtor'), ($6,$7,$3,'realtor')`,
    [
      ids.member,
      ids.search,
      ids.agent,
      ids.member2,
      ids.other,
      ids.member3,
      ids.search2,
    ],
  );
  await db.query(
    `insert into plans (id,search_id,created_at) select $1,id,created_at from searches where id=$2`,
    [ids.plan, ids.search],
  );
  await db.query(`insert into plans (id,search_id) values ($1,$2)`, [
    ids.plan2,
    ids.search2,
  ]);
  await db.query(
    `insert into homes (id,search_id,source,source_url,canonical_url,saved_by_user_id,address_line) values ($1,$2,'realtor','https://www.realtor.com/1','https://www.realtor.com/1',$3,'1 Main St')`,
    [ids.home, ids.search, ids.buyer],
  );
  await db.query(
    `insert into offer_intents (id,home_id,search_id,created_by_user_id,offer_price_cents,status) values ($1,$2,$3,$4,10000000,'draft')`,
    [ids.offer, ids.home, ids.search, ids.buyer],
  );
  for (const [deal, plan] of [
    [ids.deal, ids.plan],
    [ids.deal2, ids.plan2],
  ]) {
    await db.query(
      `insert into deals (id,plan_id,home_id,home_snapshot,origin_offer_intent_id,status,effective_on,created_by_user_id) values ($1,$2,$3,'{"addressLine":"1 Main St","city":null,"state":null,"zip":null}',$4,'under_contract','2026-11-01',$5)`,
      [
        deal,
        plan,
        plan === ids.plan ? ids.home : null,
        plan === ids.plan ? ids.offer : null,
        ids.buyer,
      ],
    );
  }
  await db.query(
    `insert into invitations (id,search_id,email,role,token_hash,invited_by_user_id,expires_at,accepted_at) values ($1,$2,'agent@example.com','realtor','initial',$3,now()+interval '14 days',now()-interval '1 day')`,
    [ids.invite, ids.search, ids.buyer],
  );
  for (const [id, deal, person, member] of [
    [ids.participant, ids.deal, ids.agent, ids.member],
    [ids.participant2, ids.deal, ids.other, ids.member2],
    [ids.participant3, ids.deal2, ids.agent, ids.member3],
  ]) {
    await db.query(
      `insert into participants (id,deal_id,user_id,role,invited_by_user_id,legacy_membership_id,legacy_invite_epoch) values ($1,$2,$3,'agent',$4,$5,$6)`,
      [
        id,
        deal,
        person,
        ids.buyer,
        member,
        person === ids.agent && deal === ids.deal ? ids.invite : null,
      ],
    );
  }
  for (const [id, plan, deal, assignee, done] of [
    [ids.open, ids.plan, ids.deal, ids.agent, false],
    [ids.done, ids.plan, ids.deal, ids.agent, true],
    [ids.otherStep, ids.plan, ids.deal, ids.other, false],
    [ids.otherSearchStep, ids.plan2, ids.deal2, ids.agent, false],
  ]) {
    await db.query(
      `insert into steps (id,plan_id,deal_id,title,domain,owner_role,assigned_user_id,reason,status,completed_at,completed_by_user_id,created_by_user_id,source_kind) values ($1,$2,$3,'Review','general','agent',$4,'Contract review',$5,case when $6 then now() end,case when $6 then $4 end,$7,'manual')`,
      [id, plan, deal, assignee, done ? "done" : "todo", done, ids.buyer],
    );
  }
  await db.query(
    `insert into documents (id,plan_id,deal_id,type,title,uploaded_by_user_id) values ($1,$2,$3,'purchase_contract','Contract',$4)`,
    [ids.document, ids.plan, ids.deal, ids.agent],
  );
  await db.query(
    `insert into step_documents (step_id,document_id,shared_with_participant_id) values ($1,$2,$3)`,
    [ids.done, ids.document, ids.participant],
  );
  await db.query(
    `insert into document_grants (document_id,participant_id,granted_by_user_id) values ($1,$2,$3)`,
    [ids.document, ids.participant, ids.buyer],
  );
  return ids;
}

// a9b9f79 lib/invites.ts acceptInvite: conditional acceptance BEFORE membership restoration.
export async function legacyAccept(
  db: SqlDb,
  ids: Record<string, string>,
  role = "realtor",
) {
  const id = crypto.randomUUID();
  await db.query(
    `insert into invitations (id,search_id,email,role,token_hash,invited_by_user_id,expires_at) values ($1,$2,'agent@example.com',$3,$4,$5,now()+interval '14 days')`,
    [id, ids.search, role, id, ids.buyer],
  );
  await db.query("begin");
  try {
    await db.query(
      `select pg_advisory_xact_lock(hashtext('accept-invite'),hashtext($1))`,
      [id],
    );
    const { rows } = await db.query(
      `update invitations set accepted_at=now() where id=$1 and accepted_at is null and revoked_at is null and expires_at>now() returning id`,
      [id],
    );
    if (rows.length !== 1) throw new Error("pending invite lost");
    await db.query(
      `update memberships set removed_at=null,role=$1 where id=$2`,
      [role, ids.member],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  return id;
}
