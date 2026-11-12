import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { getTableColumns, getTableName } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../../lib/db/schema";

const pgliteConstructions = vi.hoisted(() => ({ count: 0 }));
vi.mock("@electric-sql/pglite", async importOriginal => {
  const actual = await importOriginal<typeof import("@electric-sql/pglite")>();
  return { ...actual, PGlite: new Proxy(actual.PGlite, {
    construct(target, args, newTarget) {
      pgliteConstructions.count++;
      return Reflect.construct(target, args, newTarget);
    },
  }) };
});

const run = promisify(execFile);
const scriptPath = resolve("scripts/apply-property-facts-schema.ts");
const homeId = "00000000-0000-4000-8000-000000000001";
const searchId = "00000000-0000-4000-8000-000000000002";
const inputKey = "a".repeat(64);
const helper = () => import("../../scripts/apply-property-facts-schema");

async function legacySchema(db: PGlite) {
  for (const name of (await readdir("drizzle")).filter(name => /^\d{4}_.*\.sql$/.test(name) && name < "0015_").sort()) {
    await db.exec(await readFile(`drizzle/${name}`, "utf8"));
  }
}

async function legacyInsert(db: PGlite) {
  await db.query(`INSERT INTO "user" (id,email,email_verified,created_at,updated_at) VALUES ('facts-schema','schema@example.com',true,now(),now())`);
  await db.query(`INSERT INTO searches (id,owner_user_id,name) VALUES ($1,'facts-schema','Facts schema')`, [searchId]);
  await db.query(`INSERT INTO homes (id,search_id,source,source_url,canonical_url,saved_by_user_id,tax_annual_cents) VALUES ($1,$2,'other','https://example.com/schema','https://example.com/schema','facts-schema',120000)`, [homeId, searchId]);
}

async function sourceInsert(db: PGlite, changes: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = { home_id: homeId, source_id: "fema.flood", schema_version: 1, input_key: inputKey, status: "pending", ...changes };
  return db.query(`INSERT INTO property_fact_sources (${Object.keys(values).join(",")}) VALUES (${Object.keys(values).map((_, index) => `$${index + 1}`).join(",")}) RETURNING *`, Object.values(values));
}

describe("docs/specs/property-facts.md — additive schema and owner apply", () => {
  it("exports the two camel-case tables and exactly the source fields in the spec", () => {
    expect(schema).toHaveProperty("propertyFactSources");
    expect(schema).toHaveProperty("propertyFactAreaData");
    expect(getTableName(schema.propertyFactSources)).toBe("property_fact_sources");
    expect(Object.keys(getTableColumns(schema.propertyFactSources))).toEqual([
      "homeId", "sourceId", "schemaVersion", "inputKey", "status", "attemptId", "leaseUntil", "attemptedAt", "retryAfter", "checkedAt", "expiresAt", "reason", "facts",
    ]);
    expect(Object.keys(getTableColumns(schema.propertyFactAreaData))).toEqual([
      "sourceId", "areaKey", "resolution", "firstRequestedAt", "lastRequestedAt", "lastUsedAt", "payload", "manifest", "checkedAt", "byteSize",
    ]);
  });

  describe("PGlite only", () => {
    let db: PGlite;
    beforeAll(async () => { db = new PGlite(); await legacySchema(db); await legacyInsert(db); }, 30000);
    afterAll(async () => { await db.close(); });

    it("derives expected definitions without constructing a second database engine", async () => {
      const target = new PGlite();
      try {
        await target.exec("CREATE TABLE homes (id uuid PRIMARY KEY)");
        const before = pgliteConstructions.count;
        expect(await (await helper()).applyPropertyFactsStatements(target, true)).toEqual({ tablesApplied: true });
        expect(pgliteConstructions.count).toBe(before);
      } finally { await target.close(); }
    });

    it("reads the target's canonical definitions inside a savepoint and rolls shadow DDL back before applying", async () => {
      const target = new PGlite();
      const commands: string[] = [];
      let savepoint = false, expectedRead = false, rolledBack = false, shadows = 0;
      try {
        await target.exec("CREATE TABLE homes (id uuid PRIMARY KEY)");
        const query = async <T,>(statement: string, params?: unknown[]) => {
          commands.push(statement);
          if (/^SAVEPOINT /i.test(statement)) savepoint = true;
          if (/^CREATE TEMP TABLE /i.test(statement)) { expect(savepoint).toBe(true); shadows++; }
          if (/^CREATE TABLE /i.test(statement)) expect(rolledBack).toBe(true);
          if (/^COMMIT$/i.test(statement)) expect(rolledBack).toBe(true);
          const result = await target.query<T>(statement, params);
          if (statement.includes("pg_get_constraintdef")) {
            if (savepoint) expectedRead = true;
            // Simulate a target-version difference in canonical constraint formatting.
            // An oracle from a separate engine cannot know this target's output.
            for (const row of result.rows as { definition: { constraints: [string, string, boolean][] } }[]) {
              for (const constraint of row.definition.constraints ?? []) constraint[1] = constraint[1].replaceAll("CHECK (", "CHECK  (");
            }
          }
          if (/^ROLLBACK TO SAVEPOINT /i.test(statement)) {
            expect(expectedRead).toBe(true);
            expect(shadows).toBe(3);
            expect((await target.query("SELECT count(*)::int AS count FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind IN ('r','p')")).rows).toEqual([{ count: 0 }]);
            savepoint = false;
            rolledBack = true;
          }
          return result;
        };
        expect(await (await helper()).applyPropertyFactsStatements({ query }, true)).toEqual({ tablesApplied: true });
        expect(expectedRead).toBe(true);
        expect(rolledBack).toBe(true);
        expect(commands.at(-1)).toBe("COMMIT");
        expect((await target.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY relname")).rows).toEqual([
          { relname: "homes" }, { relname: "property_fact_area_data" }, { relname: "property_fact_sources" },
        ]);
      } finally { await target.close(); }
    });

    it("dry-run helper performs no queries; the new migration adds only the two tables", async () => {
      const { applyPropertyFactsStatements, propertyFactsStatements } = await helper();
      const query = vi.fn();
      expect(await applyPropertyFactsStatements({ query })).toEqual({ dryRun: true });
      expect(query).not.toHaveBeenCalled();
      const statements = await propertyFactsStatements();
      expect(statements.filter(sql => sql.startsWith("CREATE TABLE"))).toHaveLength(2);
      expect(statements.every(sql => /^(CREATE TABLE "property_fact_(sources|area_data)"|ALTER TABLE "property_fact_sources" ADD CONSTRAINT)/.test(sql))).toBe(true);
      const before = (await db.query("SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows;
      expect(await applyPropertyFactsStatements(db, true)).toEqual({ tablesApplied: true });
      const after = (await db.query<{ table_name: string }>("SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows;
      expect(after.filter(row => !row.table_name.startsWith("property_fact_"))).toEqual(before);
      expect([...new Set(after.filter(row => row.table_name.startsWith("property_fact_")).map(row => row.table_name))]).toEqual(["property_fact_area_data", "property_fact_sources"]);
      expect((await db.query("SELECT to_regclass('public.__drizzle_migrations') AS history")).rows).toEqual([{ history: null }]);
      expect((await db.query("SELECT to_regnamespace('drizzle') AS history")).rows).toEqual([{ history: null }]);
    });

    it("matching reruns preserve data and legacy INSERT/UPDATE/DELETE still work", async () => {
      const { applyPropertyFactsStatements } = await helper();
      const { rows } = await sourceInsert(db);
      expect(rows[0]).toMatchObject({ facts: {}, attempt_id: null, lease_until: null, attempted_at: null, checked_at: null, expires_at: null, retry_after: null, reason: null });
      expect(await applyPropertyFactsStatements(db, true)).toEqual({ tablesApplied: false });
      expect((await db.query("SELECT count(*)::int AS count FROM property_fact_sources")).rows).toEqual([{ count: 1 }]);
      await db.query("UPDATE homes SET tax_annual_cents=130000,address_line='Revised' WHERE id=$1", [homeId]);
      expect((await db.query("SELECT tax_annual_cents,address_line FROM homes WHERE id=$1", [homeId])).rows[0]).toMatchObject({ tax_annual_cents: 130000, address_line: "Revised" });
      await db.query("DELETE FROM homes WHERE id=$1", [homeId]);
      expect((await db.query("SELECT count(*)::int AS count FROM property_fact_sources")).rows).toEqual([{ count: 0 }]);
      await db.query("DELETE FROM searches WHERE id=$1", [searchId]);
      await db.query("DELETE FROM \"user\" WHERE id='facts-schema'");
      await legacyInsert(db);
    });

    it("enforces source keys, status/reason, JSON object size and home cascade", async () => {
      for (const changes of [
        { status: "unknown" }, { reason: "owner_name" }, { schema_version: 0 }, { input_key: "unhashed" },
        { facts: "[]" }, { facts: JSON.stringify({ text: "é".repeat(17000) }) }, { home_id: crypto.randomUUID() },
      ]) await expect(sourceInsert(db, changes)).rejects.toThrow();
      for (const [index, status] of ["pending", "ready", "partial", "missing", "unavailable", "disabled"].entries()) {
        await sourceInsert(db, { source_id: `source.${index}`, status, facts: JSON.stringify({ knownZero: 0 }) });
      }
      await expect(sourceInsert(db, { source_id: "source.0" })).rejects.toThrow();
      for (const reason of ["no_context", "no_match", "ambiguous", "disabled", "no_dataset", "timeout", "rate_limit", "bad_response", "source_error"]) {
        await sourceInsert(db, { source_id: `reason.${reason}`, reason });
      }
      const columns = await db.query<{ data_type: string }>("SELECT data_type FROM information_schema.columns WHERE table_name='property_fact_sources' AND column_name IN ('lease_until','attempted_at','retry_after','checked_at','expires_at')");
      expect(columns.rows).toHaveLength(5);
      expect(columns.rows.every(row => row.data_type === "timestamp with time zone")).toBe(true);
    });

    it("stores pending FCC cells without household identifiers and rejects malformed/oversize active releases", async () => {
      await db.query("INSERT INTO property_fact_area_data (source_id,area_key,resolution) VALUES ('fcc.fixed.hex8','882a134d91fffff',8)");
      const pending = (await db.query<Record<string, unknown>>("SELECT * FROM property_fact_area_data")).rows[0];
      expect(pending).toMatchObject({ payload: null, manifest: null, checked_at: null, byte_size: 0 });
      for (const field of ["first_requested_at", "last_requested_at", "last_used_at"]) expect(pending[field]).toBeTruthy();
      expect(Object.keys(pending).some(key => /^(home|user|search)_/.test(key))).toBe(false);
      await expect(db.query("INSERT INTO property_fact_area_data (source_id,area_key,resolution) VALUES ('fcc.fixed.hex8','882a134d91fffff',8)")).rejects.toThrow();
      for (const sql of [
        "UPDATE property_fact_area_data SET resolution=9",
        "UPDATE property_fact_area_data SET source_id='fcc.unknown'",
        "UPDATE property_fact_area_data SET area_key='882A134D91FFFFF'",
        "UPDATE property_fact_area_data SET byte_size=-1",
        "UPDATE property_fact_area_data SET byte_size=32769",
        "UPDATE property_fact_area_data SET payload='[]'::jsonb,manifest='{}'::jsonb,checked_at=now(),byte_size=10",
        "UPDATE property_fact_area_data SET payload='{}'::jsonb",
        "UPDATE property_fact_area_data SET payload='{\"fixed\":[]}'::jsonb,manifest='{}'::jsonb,checked_at=now(),byte_size=1",
      ]) await expect(db.query(sql)).rejects.toThrow();
      await expect(db.query("UPDATE property_fact_area_data SET payload=jsonb_build_object('text',repeat('é',17000)),manifest='{}'::jsonb,checked_at=now(),byte_size=32768")).rejects.toThrow();
      await db.query("UPDATE property_fact_area_data SET payload='{\"fixed\":[]}'::jsonb,manifest='{\"revision\":\"1\"}'::jsonb,checked_at=now(),byte_size=100");
      await db.query("INSERT INTO property_fact_area_data (source_id,area_key,resolution) VALUES ('fcc.mobile.hex9','892a134d91bffff',9)");
    });

    it.each([
      "ALTER TABLE property_fact_sources ALTER COLUMN status DROP NOT NULL",
      "ALTER TABLE property_fact_sources ALTER COLUMN facts SET DEFAULT '[]'::jsonb",
      "ALTER TABLE property_fact_sources DROP CONSTRAINT property_fact_sources_status_chk",
      "ALTER TABLE property_fact_sources DROP CONSTRAINT property_fact_sources_home_id_homes_id_fk",
      "CREATE INDEX unexpected_facts_idx ON property_fact_sources (status)",
      "ALTER TABLE property_fact_sources ADD COLUMN unexpected text",
      "ALTER TABLE property_fact_sources ENABLE ROW LEVEL SECURITY",
      "DROP TABLE property_fact_area_data",
    ])("refuses unexpected or partial existing definitions: %s", async change => {
      const { applyPropertyFactsStatements } = await helper();
      const isolated = new PGlite();
      try {
        await isolated.exec("CREATE TABLE homes (id uuid PRIMARY KEY)");
        await applyPropertyFactsStatements(isolated, true);
        await isolated.exec(change);
        await expect(applyPropertyFactsStatements(isolated, true)).rejects.toThrow(/Unexpected property facts table definitions/);
        // A refusal rolls back and leaves the connection usable.
        expect((await isolated.query("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
        if (change.startsWith("DROP TABLE")) expect((await isolated.query("SELECT to_regclass('public.property_fact_area_data') AS absent")).rows).toEqual([{ absent: null }]);
      } finally { await isolated.close(); }
    });

    it("fresh full migration chain also installs the schema", async () => {
      const fresh = new PGlite();
      try {
        for (const name of (await readdir("drizzle")).filter(name => /^\d{4}_.*\.sql$/.test(name)).sort()) await fresh.exec(await readFile(`drizzle/${name}`, "utf8"));
        expect(await (await helper()).applyPropertyFactsStatements(fresh, true)).toEqual({ tablesApplied: false });
      } finally { await fresh.close(); }
    });

    it("sets timeouts and a nonblocking advisory lock before DDL, rolling back when busy", async () => {
      const { applyPropertyFactsStatements } = await helper();
      const commands: string[] = [];
      const query = async <T,>(sql: string) => {
        commands.push(sql);
        return { rows: (sql.includes("pg_try_advisory_xact_lock") ? [{ locked: false }] : []) as T[] };
      };
      await expect(applyPropertyFactsStatements({ query }, true)).rejects.toThrow(/rollout.*lock/i);
      expect(commands).toEqual([
        "BEGIN", "SET LOCAL search_path = public, pg_catalog", "SET LOCAL lock_timeout = '2s'", "SET LOCAL statement_timeout = '15s'",
        "SELECT pg_try_advisory_xact_lock(54, 1) AS locked", "ROLLBACK",
      ]);
    });

    it("a DDL failure rolls the entire additive apply back", async () => {
      const { applyPropertyFactsStatements } = await helper();
      const empty = new PGlite();
      try {
        await expect(applyPropertyFactsStatements(empty, true)).rejects.toThrow();
        expect((await empty.query("SELECT to_regclass('public.property_fact_sources') AS absent,to_regclass('public.property_fact_area_data') AS area")).rows).toEqual([{ absent: null, area: null }]);
      } finally { await empty.close(); }
    });
  });

  it("CLI defaults to dry-run without credentials or a connection and prints only new DDL", async () => {
    const result = await run(process.execPath, [scriptPath], { env: { ...process.env, DATABASE_URL: "" } });
    expect(result.stdout).toContain("DRY RUN");
    expect(result.stdout).toContain("Target host: <not set>; database: <not set>");
    expect(result.stdout).toContain('CREATE TABLE "property_fact_sources"');
    expect(result.stdout).not.toContain('CREATE TABLE "homes"');
  });

  it("CLI redacts credentials and reports pg's effective target including host overrides", async () => {
    const result = await run(process.execPath, [scriptPath], { env: { ...process.env, DATABASE_URL: "postgresql://private-user:private-password@not-a-real-host/effective-db?host=effective-host&dbname=ignored-by-pg" } });
    expect(result.stdout).toContain('Target host: "effective-host"; database: "effective-db"');
    expect(result.stdout).toContain("DRY RUN");
    for (const secret of ["private-user", "private-password", "postgresql://", "not-a-real-host"]) expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it("CLI refuses missing explicit URL, invalid URLs and unknown/repeated flags before connecting", async () => {
    for (const [args, url] of [
      [["--apply"], ""], [["--migrate"], ""], [["--apply", "--apply"], ""], [[], "https://user:private-password@example.com/db"],
    ] as [string[], string][]) {
      await expect(run(process.execPath, [scriptPath, ...args], { env: { ...process.env, DATABASE_URL: url } })).rejects.toMatchObject({ code: 1 });
    }
  });

  it("symlinked CLI entry executes normally and still requires explicit apply credentials", async () => {
    const dir = await mkdtemp(resolve(tmpdir(), "facts-schema-"));
    try {
      const link = resolve(dir, "apply.ts");
      await symlink(scriptPath, link);
      const result = await run(process.execPath, [link], { env: { ...process.env, DATABASE_URL: "" } });
      expect(result.stdout).toContain("DRY RUN");
      await expect(run(process.execPath, [link, "--apply"], { env: { ...process.env, DATABASE_URL: "" } })).rejects.toMatchObject({ code: 1 });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
