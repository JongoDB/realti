import { describe, expect, it, vi } from "vitest";
import { historicalDatabase, publicPack, actorId } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";

async function api() { return import("../../scripts/apply-rule-review-schema"); }

describe("docs/specs/state-rules.md: RLT-38 additive review schema", () => {
  it("installs five tables on 0022, seeds imported versions AI-drafted, and replays harmlessly", async () => {
    const { migration, applyRuleReviewSchema, tables } = await api();
    const db = await historicalDatabase(migration);
    try {
      await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ($1,'seed@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      expect(await applyRuleReviewSchema(db)).toMatch(/installed/);
      expect(await applyRuleReviewSchema(db)).toMatch(/already installed/);
      expect(tables).toHaveLength(5);
      expect((await db.query("SELECT status,verification_badge,revision FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted", verification_badge: "AI-drafted", revision: 1 }]);
      expect((await db.query("SELECT next_status,actor_kind,revision FROM rule_status_events")).rows).toEqual([{ next_status: "AI-drafted", actor_kind: "import", revision: 1 }]);
      await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result) VALUES ('unpublished.rule',1,'check',$1,$1,'mismatch')", ["a".repeat(64)]);
    } finally { await db.close(); }
  });

  it("requires role and field on every non-erased correction while allowing erased tombstones", async () => {
    const db = await historicalDatabase();
    try {
      await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ($1,'required@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      for (const attribution of ["recorded", "not_recorded"]) {
        for (const [role, field] of [[null, "statement"], ["agent", null], [null, null]]) {
          await expect(db.query(`INSERT INTO rule_corrections(rule_id,version,submitter_attribution,submitter_role,category,field)
            VALUES ('TX.forms.review',1,$1,$2,'wording',$3)`, [attribution, role, field])).rejects.toThrow(/rule_corrections_valid/);
        }
      }
      await db.query(`INSERT INTO rule_corrections(rule_id,version,submitter_attribution,submitter_role,category,field)
        VALUES ('TX.forms.review',1,'erased',NULL,'wording',NULL),('TX.forms.review',1,'not_recorded','agent','wording','statement')`);
      expect((await db.query("SELECT submitter_attribution,submitter_role,field FROM rule_corrections ORDER BY submitter_attribution")).rows).toEqual([
        { submitter_attribution: "erased", submitter_role: null, field: null },
        { submitter_attribution: "not_recorded", submitter_role: "agent", field: "statement" },
      ]);
      await expect(db.query(`UPDATE rule_corrections SET field=NULL WHERE submitter_attribution='not_recorded'`)).rejects.toThrow(/rule_corrections_valid/);
    } finally { await db.close(); }
  });

  it("rejects partial installation, missing prerequisites and definition drift without writes", async () => {
    const { migration, applyRuleReviewSchema } = await api();
    const db = await historicalDatabase(migration);
    try {
      await db.exec("CREATE TABLE rule_checks (id uuid)");
      await expect(applyRuleReviewSchema(db)).rejects.toThrow(/Partial|Unexpected/);
      await db.exec("DROP TABLE rule_checks");
      await applyRuleReviewSchema(db);
      await db.exec("ALTER TABLE rule_checks ALTER COLUMN findings SET DEFAULT '[1]'::jsonb");
      await expect(applyRuleReviewSchema(db)).rejects.toThrow(/definitions|Unexpected/);
    } finally { await db.close(); }
    const old = await historicalDatabase("0022_thankful_bloodstrike.sql");
    try { await expect(applyRuleReviewSchema(old)).rejects.toThrow(/0022|prerequisite/); } finally { await old.close(); }
  });

  it("keeps check and status history immutable while account deletion erases attribution", async () => {
    const { migration, applyRuleReviewSchema } = await api();
    const db = await historicalDatabase(migration);
    try {
      await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ($1,'schema@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      await applyRuleReviewSchema(db);
      await db.query("INSERT INTO rule_status_events(rule_id,version,next_status,actor_kind,actor_id,attribution,reason,revision) VALUES ('TX.forms.review',1,'needs-re-check','owner',$1,'recorded','Review required',2)", [actorId]);
      await db.exec("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result) VALUES ('candidate',1,'draft',repeat('a',64),repeat('b',64),'failure')");
      await expect(db.exec("UPDATE rule_checks SET result='pass'")).rejects.toThrow(/immutable/);
      await expect(db.exec("DELETE FROM rule_checks")).rejects.toThrow(/immutable/);
      await expect(db.exec("TRUNCATE rule_checks CASCADE")).rejects.toThrow(/immutable/);
      await expect(db.exec("UPDATE rule_status_events SET reason='changed'")).rejects.toThrow(/immutable/);
      await expect(db.exec("DELETE FROM rule_status_events")).rejects.toThrow(/immutable/);
      await expect(db.exec("TRUNCATE rule_status_events")).rejects.toThrow(/immutable/);
      await expect(db.exec("UPDATE rule_status_events SET actor_id=NULL WHERE actor_id IS NOT NULL")).rejects.toThrow(/immutable/);
      await db.query('DELETE FROM "user" WHERE id=$1', [actorId]);
      expect((await db.query("SELECT actor_id,attribution FROM rule_status_events WHERE revision=2")).rows).toEqual([{ actor_id: null, attribution: "erased" }]);
      expect((await db.query("SELECT id FROM rule_checks")).rows).toHaveLength(1);
    } finally { await db.close(); }
  });

  it("previews offline and requires an explicit target plus apply flag", async () => {
    const { applySchemaCli } = await api();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], { DATABASE_URL: "postgresql://usernameCanary:passwordCanary@127.0.0.1:1/test?application_name=optionCanary" });
      expect(log.mock.calls.flat().join("\n")).toContain("DRY RUN");
      expect(log.mock.calls.flat().join("\n")).toContain('Target host: "127.0.0.1"; database: "test"');
      for (const canary of ["usernameCanary", "passwordCanary", "optionCanary"]) expect(log.mock.calls.flat().join("\n")).not.toContain(canary);
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow(/explicit DATABASE_URL/);
      await expect(applySchemaCli(["--bad"], {})).rejects.toThrow(/Usage/);
    } finally { log.mockRestore(); }
  });
});

describe("docs/specs/state-rules.md: RLT-38 complete definition guards", () => {
  it.each([
    ["column default", "ALTER TABLE rule_status_projection ALTER COLUMN revision SET DEFAULT 9"],
    ["index", "DROP INDEX rule_checks_rule_idx"],
    ["constraint", "ALTER TABLE rule_checks DROP CONSTRAINT rule_checks_hashes"],
    ["disabled trigger", "ALTER TABLE rule_checks DISABLE TRIGGER rule_checks_immutable"],
    ["guard body", "CREATE OR REPLACE FUNCTION public.rule_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$"],
    ["row security", "ALTER TABLE rule_checks ENABLE ROW LEVEL SECURITY"],
    ["unexpected column", "ALTER TABLE rule_review_items ADD COLUMN surprise text"],
  ])("rejects %s drift without repairing or changing older data", async (_name, sql) => {
    const { applyRuleReviewSchema } = await api();
    const db = await historicalDatabase();
    try {
      await db.exec(sql);
      await expect(applyRuleReviewSchema(db)).rejects.toThrow(/definitions/);
      expect((await db.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'rlt38_reference_%'")).rows).toEqual([]);
    } finally { await db.close(); }
  });

  it("rolls back a failed fresh application including seed and temporary catalog", async () => {
    const { migration, applyRuleReviewSchema, tables } = await api();
    const db = await historicalDatabase(migration);
    try {
      let targetInserts = 0;
      await expect(applyRuleReviewSchema({ query: async <T>(sql: string, params?: unknown[]) => {
        if (/INSERT INTO public\.rule_status_projection/.test(sql)) { targetInserts++; throw new Error("injected seed failure"); }
        return { rows: (await db.query(sql, params)).rows as T[] };
      } })).rejects.toThrow("injected seed failure");
      expect(targetInserts).toBe(1);
      expect((await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[])", [tables])).rows).toEqual([]);
      expect((await db.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'rlt38_reference_%'")).rows).toEqual([]);
    } finally { await db.close(); }
  });

  it("preserves newer warning projections and history on schema replay", async () => {
    const { migration, applyRuleReviewSchema } = await api();
    const db = await historicalDatabase(migration);
    try {
      await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ($1,'replay@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      await db.exec(`INSERT INTO state_rules(rule_id,effective_at) VALUES ('unimported.human','"as_of"');
        INSERT INTO state_rule_versions(rule_id,version,envelope,content_hash,origin) VALUES ('unimported.human',1,'{}',repeat('b',64),'human');`);
      await applyRuleReviewSchema(db);
      expect((await db.query("SELECT rule_id FROM rule_status_projection")).rows).toEqual([{ rule_id: "TX.forms.review" }]);
      await db.exec(`INSERT INTO rule_status_events(rule_id,version,previous_status,next_status,actor_kind,reason,revision) VALUES ('TX.forms.review',1,'AI-drafted','needs-re-check','system','Changed dependency',2);
        UPDATE rule_status_projection SET status='needs-re-check',revision=2 WHERE rule_id='TX.forms.review';`);
      await applyRuleReviewSchema(db);
      expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check", revision: 2 }]);
      expect((await db.query("SELECT revision FROM rule_status_events ORDER BY revision")).rows).toEqual([{ revision: 1 }, { revision: 2 }]);
    } finally { await db.close(); }
  });

  it("erases every new account reference without deleting candidate, correction or confirmation history", async () => {
    const { migration, applyRuleReviewSchema } = await api();
    const db = await historicalDatabase(migration);
    try {
      await db.query(`INSERT INTO "user"(id,email,email_verified,created_at,updated_at) VALUES ($1,'erase@example.invalid',true,now(),now())`, [actorId]);
      await importStatePack(publicPack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
      await applyRuleReviewSchema(db);
      await db.query("UPDATE rule_status_projection SET confirmed_by=$1,attribution='recorded',confirmed_at=now(),basis='Recorded public review'", [actorId]);
      await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,resolved_by,resolved_attribution) VALUES ('candidate',1,'manual','erase',$1,'recorded')", [actorId]);
      await db.query("INSERT INTO rule_corrections(rule_id,version,submitter_id,submitter_attribution,submitter_role,category,field,resolved_by,resolved_attribution) VALUES ('TX.forms.review',1,$1,'recorded','agent','wording','statement',$1,'recorded')", [actorId]);
      await db.query("UPDATE rule_corrections SET field='private-field@example.invalid',suggested_value='{\"note\":\"private-submit@example.invalid\"}',locator='{\"note\":\"private-locator\"}',disposition_reason='private-resolution' WHERE submitter_id=$1",[actorId]);
      await db.query('DELETE FROM "user" WHERE id=$1', [actorId]);
      expect((await db.query("SELECT field,suggested_value,locator,disposition_reason FROM rule_corrections")).rows).toEqual([{field:null,suggested_value:null,locator:null,disposition_reason:null}]);
      expect((await db.query("SELECT confirmed_by,attribution,basis FROM rule_status_projection")).rows).toEqual([{ confirmed_by: null, attribution: "erased", basis: "Recorded public review" }]);
      expect((await db.query("SELECT resolved_by,resolved_attribution FROM rule_review_items")).rows).toEqual([{ resolved_by: null, resolved_attribution: "erased" }]);
      expect((await db.query("SELECT submitter_id,submitter_attribution,resolved_by,resolved_attribution FROM rule_corrections")).rows).toEqual([{ submitter_id: null, submitter_attribution: "erased", resolved_by: null, resolved_attribution: "erased" }]);
    } finally { await db.close(); }
  });
});
