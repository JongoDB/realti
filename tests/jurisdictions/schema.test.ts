import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { createSearch } from "../../lib/searches/create-search";
import { applyJurisdictionSchema, jurisdictionStatements } from "../../scripts/apply-home-jurisdictions-schema";
import { backfillArguments } from "../../scripts/backfill-home-jurisdictions";
import { explicitDatabaseUrl } from "../../scripts/jurisdiction-script";
import { insertUser, resetApp } from "../helpers/db";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { fixtureFetch, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — RLT-35 additive schema and owner scripts", () => {
  beforeEach(resetApp);
  it("keeps every new column nullable and every CHECK independent of legacy columns", async () => {
    const statements = await jurisdictionStatements();
    expect(statements).toHaveLength(38);
    const newColumns = statements.filter(s => s.includes("ADD COLUMN")).map(s => s.match(/ADD COLUMN "([^"]+)"/)![1]);
    expect(newColumns).toHaveLength(23);
    for (const statement of statements.filter(statement => statement.startsWith('ALTER TABLE "homes"'))) {
      expect(statement).not.toMatch(/NOT NULL|DEFAULT|DROP|UPDATE |INSERT /);
      if (statement.includes("CHECK")) {
        const columns = [...statement.matchAll(/"homes"\."([^"]+)"/g)].map(m => m[1]);
        expect(columns.length).toBeGreaterThan(0);
        for (const column of columns) expect(newColumns).toContain(column);
      }
    }
    const columns = await getDb().execute(sql`select column_name, is_nullable from information_schema.columns where table_name = 'homes'`);
    for (const column of columns.rows as { column_name: string; is_nullable: string }[]) if (newColumns.includes(column.column_name)) expect(column.is_nullable).toBe("YES");
  });
  it("allows legacy INSERT, address UPDATE, SELECT and DELETE with resolved facts present", async () => {
    const actor = (await insertUser("legacy@example.com")).id;
    const search = await createSearch(actor, "Legacy");
    if (!search.ok) throw new Error("search");
    const id = crypto.randomUUID();
    await getDb().execute(sql`insert into homes (id, search_id, source, source_url, canonical_url, saved_by_user_id, address_line, city, state, zip) values (${id}, ${search.searchId}, 'other', 'https://example.com/legacy', 'https://example.com/legacy', ${actor}, '1400 John F Kennedy Blvd', 'Philadelphia', 'PA', '19107')`);
    await resolveHome(actor, search.searchId, id, { fetchImpl: fixtureFetch() });
    await getDb().execute(sql`update homes set address_line = '200 W Washington St', state = 'AZ', city = 'Phoenix', zip = '85003' where id = ${id}`);
    const [row] = await getDb().select().from(homes).where(eq(homes.id, id));
    expect(row.countyFips).toBe("42101");
    expect(row.state).toBe("AZ");
    await getDb().execute(sql`delete from homes where id = ${id}`);
    expect(await getDb().select().from(homes).where(eq(homes.id, id))).toHaveLength(0);
  });
  it("rejects invalid new identifier pairs without constraining old address facts", async () => {
    const actor = (await insertUser("checks@example.com")).id;
    const search = await createSearch(actor, "Checks");
    if (!search.ok) throw new Error("search");
    const saved = await saveHome(actor, search.searchId, { url: "https://example.com/checks", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    await expect(getDb().update(homes).set({ countyFips: "42101" }).where(eq(homes.id, saved.homeId))).rejects.toThrow();
    await expect(getDb().update(homes).set({ stateFips: "42", jurisdictionState: "PA", countyFips: "24101", countyName: "Wrong state" }).where(eq(homes.id, saved.homeId))).rejects.toThrow();
  });
  it("defaults schema apply to printing only new DDL and requires explicit credentials/flags", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await applyJurisdictionSchema([], {});
    expect(log.mock.calls[0][0]).toContain("Dry run");
    await expect(applyJurisdictionSchema(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
    expect(() => explicitDatabaseUrl({})).toThrow();
    expect(backfillArguments([])).toEqual({ apply: false, after: undefined, limit: 200 });
    for (const args of [["--after"], ["--after", "oops"], ["--limit"], ["--limit", "0"], ["--limit", "1.5"], ["--unknown"]]) expect(() => backfillArguments(args)).toThrow();
    expect(readFileSync("scripts/backfill-home-jurisdictions.ts", "utf8")).not.toContain("dotenv");
    log.mockRestore();
  });
});

describe("docs/specs/deal-model.md — one-off schema application against PGlite only", () => {
  it("applies only new statements idempotently and validates existing definitions before accepting them", async () => {
    const { applyJurisdictionStatements } = await import("../../scripts/apply-home-jurisdictions-schema");
    const client = await createTestDatabase({ before: "0000_" });
    const query = { query: async (text: string, values?: unknown[]) => { const result = await client.query(text, values); return { rows: result.rows, rowCount: result.rows.length }; } } as unknown as Pick<import("pg").PoolClient, "query">;
    try {
      await client.exec('create table homes (id uuid primary key, address_line text)');
      const statements = await jurisdictionStatements();
      await applyJurisdictionStatements(query, statements);
      await applyJurisdictionStatements(query, statements);
      await client.exec("insert into homes (id, address_line) values (gen_random_uuid(), 'Public Hall')");
      await expect(client.exec("update homes set geocode_latitude = 91, geocode_longitude = 0")).rejects.toThrow();
      await expect(client.exec("update homes set geocode_latitude = 1, geocode_longitude = null")).rejects.toThrow();
      await expect(client.exec("update homes set jurisdiction_lookup = '{}'::jsonb")).rejects.toThrow();
      await client.exec('alter table homes drop constraint homes_geocode_point_chk; alter table homes alter column geocode_latitude type text');
      await expect(applyJurisdictionStatements(query, statements)).rejects.toThrow("rolled back");
      await client.exec('alter table homes alter column geocode_latitude type double precision using geocode_latitude::double precision; alter table homes drop constraint homes_jurisdiction_key_chk; alter table homes add constraint homes_jurisdiction_key_chk check (jurisdiction_address_key is null)');
      await expect(applyJurisdictionStatements(query, statements)).rejects.toThrow("rolled back");
    } finally { await client.close(); }
  });
});
