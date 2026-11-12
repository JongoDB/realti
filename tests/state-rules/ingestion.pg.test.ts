// RLT37_POSTGRES=1 npx vitest run tests/state-rules/ingestion.pg.test.ts
// Uses only a disposable localhost PostgreSQL 17; no DATABASE_URL is read.
import { readFileSync,readdirSync } from "node:fs";
import { beforeAll,afterAll,describe,expect,it } from "vitest";
import type { Client } from "pg";
import { applySourceIngestionSchema,migration } from "../../scripts/apply-source-ingestion-schema";
import { startPostgres17 } from "./native-postgres";
let cluster: Awaited<ReturnType<typeof startPostgres17>>;let db:Client;
describe.skipIf(process.env.RLT37_POSTGRES!=="1")("docs/specs/state-rules.md: ingestion native PostgreSQL 17",() => {
  beforeAll(async () => {
    cluster=await startPostgres17();db=await cluster.connect();
    for(const file of readdirSync("drizzle").filter((s) => /^\d{4}_.*\.sql$/.test(s) && s<migration).sort()) await db.query(readFileSync(`drizzle/${file}`,"utf8"));
  },60000);
  afterAll(async () => {await db?.end();await cluster?.stop();});
  it("applies twice and refuses drift using native catalog definitions",async () => {
    expect((await db.query("SHOW server_version_num")).rows[0].server_version_num).toMatch(/^17/);
    expect(await applySourceIngestionSchema(db)).toMatch(/installed/);
    expect(await applySourceIngestionSchema(db)).toMatch(/already installed/);
    await db.query("ALTER TABLE rule_usage ALTER COLUMN reserved_credits SET DEFAULT 99");
    await expect(applySourceIngestionSchema(db)).rejects.toThrow(/definitions/);
    expect((await db.query("SELECT column_default FROM information_schema.columns WHERE table_name='rule_usage' AND column_name='reserved_credits'")).rows[0].column_default).toBe("99");
  });
});
