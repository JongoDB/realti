import { localNodeEnv } from "../helpers/local-node-env.mjs";
// Opt-in actual PostgreSQL 17, isolated in a disposable local Docker container.
// Requires a cached postgres:17 image; never pulls or reads DATABASE_URL.
// RLT104_POSTGRES=1 npx vitest run tests/state-rules/storage.pg.test.ts
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applyStatePackSchema,
  migration,
  tables,
} from "../../scripts/apply-state-pack-schema";
import { importStatePack } from "../../lib/state-rules/packs";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { actorId, publicPack } from "./storage-fixtures";
import { startPostgres17 } from "./native-postgres";

let cluster: Awaited<ReturnType<typeof startPostgres17>>;
let db: Client;
describe.skipIf(process.env.RLT104_POSTGRES !== "1")(
  "docs/specs/state-rules.md: native PostgreSQL 17 rollout",
  () => {
    beforeAll(async () => {
      cluster = await startPostgres17();
      db = await cluster.connect();
    }, 60000);
    afterAll(async () => {
      await db?.end();
      await cluster?.stop();
    });
    beforeEach(async () => {
      await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
      for (const name of readdirSync("drizzle")
        .filter((n) => /^\d{4}_.*\.sql$/.test(n) && n < migration)
        .sort())
        await db.query(readFileSync(join("drizzle", name), "utf8"));
    });
    it("applies twice against PostgreSQL 17 catalog definitions and refuses drift without changing it", async () => {
      expect(
        (await db.query("SHOW server_version_num")).rows[0].server_version_num,
      ).toMatch(/^17/);
      await expect(applyStatePackSchema(db)).resolves.toMatch(/installed/);
      await expect(applyStatePackSchema(db)).resolves.toMatch(
        /already installed/,
      );
      await db.query(
        "ALTER TABLE rule_sources ALTER COLUMN interval_days SET DEFAULT 31",
      );
      const statements: string[] = [];
      const observed: RulesConnection = {
        query: async <T>(statement: string, params?: unknown[]) => {
          statements.push(statement);
          return { rows: (await db.query(statement, params)).rows as T[] };
        },
      };
      await expect(applyStatePackSchema(observed)).rejects.toThrow(
        /definitions/,
      );
      expect(statements.some((s) => /^(CREATE|ALTER|DROP)/.test(s))).toBe(
        false,
      );
      expect(
        (
          await db.query(
            "SELECT column_default FROM information_schema.columns WHERE table_name='rule_sources' AND column_name='interval_days'",
          )
        ).rows[0].column_default,
      ).toBe("31");
    });
    it("refuses partial native installs without adding or repairing anything", async () => {
      await db.query("CREATE TABLE state_rules (id uuid)");
      await expect(applyStatePackSchema(db)).rejects.toThrow(
        /partial installation/,
      );
      expect(
        (
          await db.query(
            "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[])",
            [tables],
          )
        ).rows,
      ).toEqual([{ table_name: "state_rules" }]);
      expect(
        (
          await db.query(
            "SELECT column_name FROM information_schema.columns WHERE table_name='state_rules'",
          )
        ).rows,
      ).toEqual([{ column_name: "id" }]);
    });
    it("an import fails fast while another operation owns the advisory lock", async () => {
      await applyStatePackSchema(db);
      const other = await cluster.connect();
      try {
        await other.query("BEGIN");
        await other.query("SELECT pg_advisory_xact_lock(104,36)");
        const start = Date.now();
        await expect(
          importStatePack(publicPack(), {
            apply: true,
            databaseUrl: cluster.url,
            importedBy: actorId,
            connect: async () => db,
          }),
        ).rejects.toThrow(/holds the lock/);
        expect(Date.now() - start).toBeLessThan(3000);
        expect(
          (
            await db.query(
              "SELECT count(*)::int AS count FROM state_pack_releases",
            )
          ).rows[0].count,
        ).toBe(0);
      } finally {
        await other.query("ROLLBACK");
        await other.end();
      }
    });
    it("CLI --apply through a realpath alias imports successfully and redacts credentials", async () => {
      await applyStatePackSchema(db);
      await db.query(
        "INSERT INTO public.\"user\" (id,email,email_verified,created_at,updated_at) VALUES ($1,'local@example.invalid',true,now(),now())",
        [actorId],
      );
      const path = join(cluster.dir, "pack.json"),
        link = join(cluster.dir, "import-alias.ts");
      writeFileSync(path, JSON.stringify(publicPack()));
      symlinkSync(resolve("scripts/import-state-pack.ts"), link);
      const output = execFileSync(
        process.execPath,
        ["--import", "tsx", link, path, "--apply", "--imported-by", actorId],
        {
          encoding: "utf8",
          env: localNodeEnv({ ...process.env, DATABASE_URL: cluster.url }),
        },
      );
      expect(output).toContain('"mode": "apply"');
      expect(output).toContain(
        'Target host: "127.0.0.1"; database: "postgres"',
      );
      expect(output).not.toContain("never-log-this-password");
      expect(
        (
          await db.query(
            "SELECT count(*)::int AS count FROM state_rule_versions",
          )
        ).rows[0].count,
      ).toBe(1);
      expect(
        (await db.query("SELECT imported_by FROM state_pack_releases")).rows[0]
          .imported_by,
      ).toBe(actorId);
    });
  },
);
