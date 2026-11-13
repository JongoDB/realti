import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applySchemaCli,
  applyStatePackSchema,
  migration,
  schemaStatements,
  tables,
  setStatePackSchemaReferenceForTests,
} from "../../scripts/apply-state-pack-schema";
import {
  historicalDatabase,
  publicPack,
  actorId,
  resetStorage,
} from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import type { RulesConnection } from "../../lib/state-rules/persistence";

beforeAll(async () => {
  const reference = await historicalDatabase("0015_");
  try { await setStatePackSchemaReferenceForTests(reference); }
  finally { await reference.close(); }
});
afterAll(() => setStatePackSchemaReferenceForTests(null));

const tableNames = async (db: PGlite) =>
  (
    await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name",
    )
  ).rows.map((r) => r.table_name);
describe("docs/specs/state-rules.md: additive schema rollout", () => {
  it("the full migration snapshot built from empty PGlite includes its tables", async () => {
    const empty = await historicalDatabase();
    try {
      const installed = await tableNames(empty);
      for (const table of tables)
        expect(installed).toContain(table);
    } finally {
      await empty.close();
    }
  });
  it("the one-off adds only its tables to the pre-change schema", async () => {
    const db = await historicalDatabase(migration);
    try {
      const before = await tableNames(db);
      await expect(applyStatePackSchema(db)).resolves.toMatch(/installed/);
      expect(
        (await tableNames(db)).filter((t) => !before.includes(t)).sort(),
      ).toEqual([...tables].sort());
      await expect(applyStatePackSchema(db)).resolves.toMatch(
        /already installed/,
      );
      for (const statement of schemaStatements()) {
        const changedTable = statement.match(
          /^(?:ALTER TABLE|CREATE TABLE) "([a-z_]+)"/,
        );
        if (changedTable) expect(tables).toContain(changedTable[1]);
      }
      expect(await tableNames(db)).not.toContain("__drizzle_migrations");
    } finally {
      await db.close();
    }
  });
  it("refuses partial installs and wrong definitions, including altered immutability functions", async () => {
    const db = await historicalDatabase(migration);
    try {
      await db.exec("CREATE TABLE state_rules (id uuid)");
      await expect(applyStatePackSchema(db)).rejects.toThrow(
        /partial installation/,
      );
      await db.exec("DROP TABLE state_rules");
      await applyStatePackSchema(db);
      await db.exec(
        "ALTER TABLE rule_sources ALTER COLUMN interval_days SET DEFAULT 29",
      );
      await expect(applyStatePackSchema(db)).rejects.toThrow(/definitions/);
      await db.exec(
        "ALTER TABLE rule_sources ALTER COLUMN interval_days SET DEFAULT 30",
      );
      await db.exec(
        "ALTER TABLE rule_source_snapshots DISABLE TRIGGER rule_source_snapshots_immutable",
      );
      await expect(applyStatePackSchema(db)).rejects.toThrow(/definitions/);
      await db.exec(
        "ALTER TABLE rule_source_snapshots ENABLE TRIGGER rule_source_snapshots_immutable",
      );
      await db.exec(
        "CREATE OR REPLACE FUNCTION public.state_pack_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$",
      );
      await expect(applyStatePackSchema(db)).rejects.toThrow(/definitions/);
    } finally {
      await db.close();
    }
  });
  it("failed schema application is atomic", async () => {
    const db = await historicalDatabase(migration);
    let inserts = 0;
    const failing: RulesConnection = {
      query: async (statement, params) => {
        if (statement.startsWith("CREATE TABLE") && ++inserts === 4)
          throw new Error("Injected DDL failure");
        return db.query(statement, params);
      },
    };
    try {
      const before = await tableNames(db);
      await expect(applyStatePackSchema(failing)).rejects.toThrow(
        /Injected DDL failure/,
      );
      expect(await tableNames(db)).toEqual(before);
      await expect(applyStatePackSchema(db)).resolves.toMatch(/installed/);
    } finally {
      await db.close();
    }
  });
  it("both import and schema take the same advisory lock and bounded timeouts", async () => {
    const queries: string[] = [];
    const db = await historicalDatabase(migration);
    const observed: RulesConnection = {
      query: async (statement, params) => {
        queries.push(statement);
        return db.query(statement, params);
      },
    };
    try {
      await applyStatePackSchema(observed);
      expect(queries).toContain("SET LOCAL lock_timeout='2s'");
      expect(queries).toContain("SET LOCAL statement_timeout='30s'");
      expect(queries).toContain(
        "SELECT pg_try_advisory_xact_lock(104,36) AS locked",
      );
    } finally {
      await db.close();
    }
  });
  it("source identity and rights stay fixed while scheduling, health and approved limits can change", async () => {
    const db = await resetStorage();
    try {
      await importStatePack(publicPack(), {
        apply: true,
        databaseUrl: "postgresql://localhost/isolated",
        importedBy: actorId,
        connect: async () => db,
      });
      for (const column of [
        "canonical_url",
        "allowed_host",
        "allowed_path",
        "rights",
        "publisher",
        "permission_notes",
      ]) {
        await expect(
          db.exec(`UPDATE rule_sources SET ${column}='changed'`),
        ).rejects.toThrow(/identity and rights/);
      }
      await db.exec(
        "UPDATE rule_sources SET max_pdf_pages=75,interval_days=45,next_due_at=now(),last_attempt_at=now(),last_success_at=now(),health='healthy'",
      );
      await expect(
        db.exec("UPDATE rule_sources SET max_pdf_pages=0"),
      ).rejects.toThrow(/rule_sources_limits/);
    } finally {
      await db.close();
    }
  });
  it("published versions cannot gain source or calendar dependencies in a later transaction", async () => {
    const db = await resetStorage();
    try {
      const pack = publicPack();
      await importStatePack(pack, {
        apply: true,
        databaseUrl: "postgresql://localhost/isolated",
        importedBy: actorId,
        connect: async () => db,
      });
      const c = pack.rules[0].citations[0];
      await expect(
        db.query(
          "INSERT INTO rule_version_sources (rule_id,version,source_id,snapshot_hash,quote,locator) VALUES ($1,1,$2,$3,$4,$5)",
          [
            pack.rules[0].ruleId,
            c.sourceId,
            c.snapshotHash,
            c.quote,
            JSON.stringify(c.locator),
          ],
        ),
      ).rejects.toThrow(/creation transaction/);
      const release = (
        await db.query<{ id: string }>("SELECT id FROM state_pack_releases")
      ).rows[0].id;
      await expect(
        db.query(
          "INSERT INTO rule_version_calendars (rule_id,version,calendar_id,calendar_version,pack_id) VALUES ($1,1,'extra-calendar',1,$2)",
          [pack.rules[0].ruleId, release],
        ),
      ).rejects.toThrow(/creation transaction/);
    } finally {
      await db.close();
    }
  });
  it("TRUNCATE cannot erase immutable tables, including through account cascade", async () => {
    const db = await historicalDatabase();
    try {
      for (const table of tables)
        await expect(db.exec(`TRUNCATE ${table} CASCADE`)).rejects.toThrow(
          /immutable/,
        );
      await expect(db.exec('TRUNCATE public."user" CASCADE')).rejects.toThrow(
        /immutable/,
      );
    } finally {
      await db.close();
    }
  });
  it("guards immutable versions, snapshots, dependencies and releases in the database", async () => {
    const db = await resetStorage();
    try {
      await importStatePack(publicPack(), {
        apply: true,
        databaseUrl: "postgresql://localhost/isolated",
        importedBy: actorId,
        connect: async () => db,
      });
      for (const statement of [
        "UPDATE state_rule_versions SET content_hash=repeat('a',64)",
        "DELETE FROM state_rule_versions",
        "UPDATE rule_source_snapshots SET normalized_text='changed'",
        "DELETE FROM rule_version_sources",
        "UPDATE state_pack_releases SET release=2",
        "DELETE FROM state_pack_releases",
      ])
        await expect(db.exec(statement)).rejects.toThrow(/immutable/);
      await expect(
        db.exec(
          "INSERT INTO rule_version_sources (rule_id,version,source_id,snapshot_hash,quote,locator) VALUES ('missing',1,'missing',repeat('a',64),'quote','{}')",
        ),
      ).rejects.toThrow(/creation transaction/);
    } finally {
      await db.close();
    }
  });
  it("schema CLI defaults to offline dry-run, rejects implicit apply and logs only the parsed target", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {
        DATABASE_URL:
          "postgresql://secret-user:secret-password@127.0.0.1:54345/throwaway?application_name=secret-option",
      });
      const output = log.mock.calls.flat().join("\n");
      expect(output).toMatch(/Target host: "127.0.0.1"; database: "throwaway"/);
      expect(output).not.toMatch(/secret-user|secret-password|secret-option/);
      expect(output).toMatch(/DRY RUN: no connection or writes/);
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow(
        /explicit DATABASE_URL/,
      );
      await expect(applySchemaCli(["--typo"], {})).rejects.toThrow(/Usage/);
    } finally {
      log.mockRestore();
    }
  });
});
