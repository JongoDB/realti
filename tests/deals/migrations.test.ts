import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { isolatedDb, seed } from "./fixtures";

let db: PGlite;
let ids: Record<string, string>;
beforeAll(async () => {
  db = await isolatedDb();
}, 60000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(`truncate searches cascade`);
  await db.exec('delete from "user"');
  ids = await seed(db);
});

describe("docs/specs/deal-model.md", () => {
  it("indexes every new foreign key without depending on an active-row partial index", async () => {
    const missing = await db.query(`select c.conname from pg_constraint c
      where c.contype='f' and c.conrelid in ('plans'::regclass,'deals'::regclass,'participants'::regclass,'steps'::regclass,'documents'::regclass,'step_documents'::regclass,'document_grants'::regclass)
      and not exists (select 1 from pg_index i where i.indrelid=c.conrelid and i.indpred is null and i.indisvalid and i.indkey[0]=c.conkey[1])`);
    expect(missing.rows).toEqual([]);
  });

  it.each([
    ["plans", "facts='[]'"],
    ["plans", 'facts=\'{"well":"yes"}\''],
    ["plans", 'facts=\'{"financing_type":"unknown"}\''],
    ["deals", "status='pending'"],
    ["deals", "status='closed'"],
    ["deals", "closed_on='2026-11-02'"],
    ["deals", "status='terminated',terminated_on='2026-10-31'"],
    ["deals", "home_snapshot='{}'"],
    [
      "deals",
      'home_snapshot=\'{"addressLine":7,"city":null,"state":null,"zip":null}\'',
    ],
    ["participants", "role='buyer'"],
    ["participants", "legacy_membership_id=null"],
    ["participants", "role='lender'"],
    ["steps", "title=''"],
    ["steps", "title=repeat('x',201)"],
    ["steps", "reason=''"],
    ["steps", "reason=repeat('x',4001)"],
    ["steps", "domain='underwriting'"],
    ["steps", "owner_role='family'"],
    ["steps", "status='waiting'"],
    ["steps", "status='done'"],
    ["steps", "completed_at=now()"],
    ["steps", "completed_actor_erased=true"],
    ["steps", "source_kind='unknown'"],
    ["steps", "source_url='http://example.com',source_quote='q'"],
    ["steps", "source_url='https://example.com'"],
    ["steps", "source_kind='state_rule'"],
    ["steps", "source_kind='document'"],
    [
      "steps",
      "source_quote=repeat('x',20001),source_url='https://example.com'",
    ],
    ["steps", "source_locator=repeat('x',501)"],
    ["steps", "source_rule_key=repeat('x',201)"],
    [
      "steps",
      "counts_from_key=repeat('x',201),period_days=1,day_basis='calendar'",
    ],
    ["steps", "period_days=1"],
    ["steps", "day_basis='calendar'"],
    ["steps", "counts_from_key='contract_effective'"],
    [
      "steps",
      "period_days=3661,day_basis='calendar',counts_from_key='contract_effective'",
    ],
    [
      "steps",
      "period_days=-1,day_basis='calendar',counts_from_key='contract_effective'",
    ],
    [
      "steps",
      "period_days=2,day_basis='weekdays',counts_from_key='contract_effective'",
    ],
    ["steps", "counting_convention='[]'"],
    ["documents", "type='bank_statement'"],
    ["documents", "type='other'"],
    ["documents", "title=''"],
    ["documents", "byte_size=0"],
    ["documents", "content_sha256='bad'"],
  ])("rejects invalid %s fields: %s", async (table, fields) => {
    const key = {
      plans: ids.plan,
      deals: ids.deal,
      participants: ids.participant,
      steps: ids.open,
      documents: ids.document,
    }[table];
    await expect(
      db.query(`update ${table} set ${fields} where id=$1`, [key]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("enforces one Plan, one active Deal, and one active professional per Deal while retaining history", async () => {
    await expect(
      db.query(`insert into plans (search_id) values ($1)`, [ids.search]),
    ).rejects.toMatchObject({ code: "23505" });
    const insertDeal = () =>
      db.query(
        `insert into deals (plan_id,home_snapshot,status,effective_on) values ($1,'{"addressLine":null,"city":null,"state":null,"zip":null}','under_contract','2026-11-03') returning id`,
        [ids.plan],
      );
    await expect(insertDeal()).rejects.toMatchObject({ code: "23505" });
    await db.query(
      `update deals set status='terminated',terminated_on='2026-11-02' where id=$1`,
      [ids.deal],
    );
    expect((await insertDeal()).rows).toHaveLength(1);
    const insertParticipant = () =>
      db.query(
        `insert into participants (deal_id,user_id,role) values ($1,$2,'lender') returning id`,
        [ids.deal, ids.agent],
      );
    await expect(insertParticipant()).rejects.toMatchObject({ code: "23505" });
    await db.query(`update participants set removed_at=now() where id=$1`, [
      ids.participant,
    ]);
    expect((await insertParticipant()).rows[0]).not.toEqual({
      id: ids.participant,
    });
    expect(
      (await db.query(`select participant_id from document_grants`)).rows,
    ).toEqual([{ participant_id: ids.participant }]);
    expect(
      (await db.query(`select shared_with_participant_id from step_documents`))
        .rows,
    ).toEqual([{ shared_with_participant_id: ids.participant }]);
  });

  it("round trips local dates, optional annual conventions, and all day-count inputs without arithmetic", async () => {
    for (const [period, basis, key, convention] of [
      [null, null, null, { version: 1, annual: { month: 4, day: 15 } }],
      [
        0,
        "calendar",
        "contract_effective",
        { version: 1, includeAnchor: true },
      ],
      [
        3660,
        "business",
        "disclosure_received",
        { version: 1, calendar: "US", cutoff: "17:00" },
      ],
    ]) {
      await db.query(
        `update steps set due_on='2027-04-15',period_days=$1,day_basis=$2,counts_from_key=$3,counting_convention=$4 where id=$5`,
        [period, basis, key, JSON.stringify(convention), ids.open],
      );
      expect(
        (
          await db.query(
            `select due_on::text,counts_from_on,period_days,day_basis,counts_from_key,counting_convention from steps where id=$1`,
            [ids.open],
          )
        ).rows,
      ).toEqual([
        {
          due_on: "2027-04-15",
          counts_from_on: null,
          period_days: period,
          day_basis: basis,
          counts_from_key: key,
          counting_convention: convention,
        },
      ]);
    }
    await db.query(
      `update steps set source_kind='state_rule',source_url='https://example.com/rule',source_quote='Quoted rule',source_rule_key='tx.example',source_rule_version='1' where id=$1`,
      [ids.open],
    );
    expect(
      (
        await db.query(
          `select source_rule_key,source_quote from steps where id=$1`,
          [ids.open],
        )
      ).rows,
    ).toEqual([{ source_rule_key: "tx.example", source_quote: "Quoted rule" }]);
  });

  it("defaults to private metadata and creates UUIDs/timestamptz without storage bytes or public URLs", async () => {
    expect(
      (await db.query(`select facts from plans where id=$1`, [ids.plan])).rows,
    ).toEqual([{ facts: {} }]);
    expect(
      (
        await db.query(
          `select storage_ref,mime_type,byte_size,content_sha256 from documents where id=$1`,
          [ids.document],
        )
      ).rows,
    ).toEqual([
      {
        storage_ref: null,
        mime_type: null,
        byte_size: null,
        content_sha256: null,
      },
    ]);
    const rows = await db.query<{
      table_name: string;
      column_name: string;
      data_type: string;
      column_default: string;
    }>(
      `select table_name,column_name,data_type,column_default from information_schema.columns where table_schema='public' and table_name in ('plans','deals','participants','steps','documents') and column_name in ('id','created_at','updated_at')`,
    );
    expect(rows.rows).toHaveLength(15);
    for (const row of rows.rows) {
      expect(row.data_type).toBe(
        row.column_name === "id" ? "uuid" : "timestamp with time zone",
      );
      expect(row.column_default).toBe(
        row.column_name === "id" ? "gen_random_uuid()" : "now()",
      );
    }
  });

  it("deletes only Step attachments, nulls deleted source/participant links, and cascades an entire search", async () => {
    await db.query(
      `update steps set source_kind='document',source_document_id=$1,source_quote='Clause 1' where id=$2`,
      [ids.document, ids.open],
    );
    await db.query(`delete from participants where id=$1`, [ids.participant]);
    expect(
      (await db.query(`select shared_with_participant_id from step_documents`))
        .rows,
    ).toEqual([{ shared_with_participant_id: null }]);
    expect((await db.query(`select * from document_grants`)).rows).toEqual([]);
    await db.query(`delete from steps where id=$1`, [ids.done]);
    expect((await db.query(`select * from step_documents`)).rows).toEqual([]);
    expect((await db.query(`select id from documents`)).rows).toEqual([
      { id: ids.document },
    ]);
    await db.query(`delete from documents where id=$1`, [ids.document]);
    expect(
      (
        await db.query(
          `select source_document_id,source_quote,source_kind from steps where id=$1`,
          [ids.open],
        )
      ).rows,
    ).toEqual([
      {
        source_document_id: null,
        source_quote: "Clause 1",
        source_kind: "document",
      },
    ]);
    await db.query(`delete from searches where id=$1`, [ids.search]);
    for (const table of ["plans", "deals", "participants", "steps"]) {
      expect(
        (await db.query(`select count(*)::int as n from ${table}`)).rows,
      ).toEqual([{ n: 1 }]);
    }
  });

  it("permits TRUST's explicit actor erasure without losing completion timestamps or provenance", async () => {
    await db.exec(
      `insert into "user" (id,email,email_verified,created_at,updated_at) values ('erased','erased@example.com',true,now(),now())`,
    );
    await db.query(
      `update steps set completed_by_user_id='erased',assigned_user_id='erased',created_by_user_id='erased' where id=$1`,
      [ids.done],
    );
    await db.query(`update deals set created_by_user_id='erased' where id=$1`, [
      ids.deal,
    ]);
    await db.query(
      `update documents set uploaded_by_user_id='erased' where id=$1`,
      [ids.document],
    );
    await db.query(
      `update participants set invited_by_user_id='erased' where id=$1`,
      [ids.participant],
    );
    await db.query(`update document_grants set granted_by_user_id='erased'`);
    await expect(
      db.query(`delete from "user" where id='erased'`),
    ).rejects.toMatchObject({ code: "23514" });
    await db.query(`update steps set completed_actor_erased=true where id=$1`, [
      ids.done,
    ]);
    await db.query(`delete from "user" where id='erased'`);
    expect(
      (
        await db.query(
          `select completed_by_user_id,completed_actor_erased,completed_at is not null as timestamp_retained,assigned_user_id,created_by_user_id from steps where id=$1`,
          [ids.done],
        )
      ).rows,
    ).toEqual([
      {
        completed_by_user_id: null,
        completed_actor_erased: true,
        timestamp_retained: true,
        assigned_user_id: null,
        created_by_user_id: null,
      },
    ]);
    expect(
      (
        await db.query(
          `select uploaded_by_user_id from documents where id=$1`,
          [ids.document],
        )
      ).rows,
    ).toEqual([{ uploaded_by_user_id: null }]);
  });
});
