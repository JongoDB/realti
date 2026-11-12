import { describe, expect, it, vi } from "vitest";
import { applySchemaCli, applySourceIngestionSchema, migration, schemaStatements, tables } from "../../scripts/apply-source-ingestion-schema";
import { historicalDatabase } from "./storage-fixtures";

describe("docs/specs/state-rules.md: ingestion additive rollout", () => {
  it("applies only job/usage tables to pre-change PGlite twice",async () => {
    const db=await historicalDatabase(migration);
    try {
      expect((await db.query("SELECT * FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[])",[tables])).rows).toHaveLength(0);
      expect(await applySourceIngestionSchema(db)).toMatch(/installed/);
      expect(await applySourceIngestionSchema(db)).toMatch(/already installed/);
      expect((await db.query("SELECT * FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[])",[tables])).rows).toHaveLength(2);
      expect(schemaStatements().every((s) => /(?:CREATE TABLE|ALTER TABLE|CREATE INDEX) "rule_(?:jobs|usage)/.test(s))).toBe(true);
    } finally {await db.close();}
  });
  it("refuses partial installs and definition drift atomically",async () => {
    const db=await historicalDatabase(migration);
    try {
      await db.exec("CREATE TABLE rule_jobs (id uuid)");
      await expect(applySourceIngestionSchema(db)).rejects.toThrow(/Partial/);
      await db.exec("DROP TABLE rule_jobs");
      await applySourceIngestionSchema(db);
      await db.exec("ALTER TABLE rule_usage ALTER COLUMN reserved_credits SET DEFAULT 99");
      await expect(applySourceIngestionSchema(db)).rejects.toThrow(/definitions/);
      expect((await db.query<{column_default:string}>("SELECT column_default FROM information_schema.columns WHERE table_name='rule_usage' AND column_name='reserved_credits'")).rows[0].column_default).toBe("99");
    } finally {await db.close();}
  });
  it("dry-runs without connecting and requires both apply flag and explicit target",async () => {
    const logged=vi.spyOn(console,"log").mockImplementation(() => {});
    try {
      await applySchemaCli([],{DATABASE_URL:"postgresql://private-user:secret@127.0.0.1:1/local-probe"});
      const output=logged.mock.calls.flat().join("\n");
      expect(output).toContain("DRY RUN");expect(output).toContain("local-probe");expect(output).not.toContain("secret");expect(output).not.toContain("private-user");
      await expect(applySchemaCli(["--apply"],{})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--other"],{})).rejects.toThrow("Usage:");
    } finally {logged.mockRestore();}
  });
  it("probes expected definitions in a rolled-back schema without dropping live tables",async()=>{
    const db=await historicalDatabase();const statements:string[]=[];
    try{
      await applySourceIngestionSchema({query:async<T>(statement:string,params?:unknown[])=>{statements.push(statement);return {rows:(await db.query(statement,params)).rows as T[]};}});
      expect(statements.some(s=>/^DROP TABLE/i.test(s))).toBe(false);
      expect(statements.some(s=>/^CREATE SCHEMA/i.test(s))).toBe(true);
      expect((await db.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'rlt37_reference%'")).rows).toHaveLength(0);
    }finally{await db.close();}
  });

});
