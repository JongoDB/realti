import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countCriteria, inventoryMain, refuseTarget, type Queryable } from "../../scripts/criteria-inventory";

// docs/specs/ci-hardening.md § RLT-33, "Read-only inventory". A disposable in-memory PGlite only.
const drizzle = new URL("../../drizzle/", import.meta.url);
const migrations = readdirSync(drizzle).filter((name) => /^\d{4}_.*\.sql$/.test(name)).sort();
const secretRule = "private-rule-canary";

describe("docs/specs/ci-hardening.md › RLT-33 criteria inventory", () => {
  let db: PGlite;
  const now = () => new Date("2026-11-28T12:00:00.000Z");

  beforeAll(async () => {
    db = new PGlite();
    for (const name of migrations) await db.exec(readFileSync(new URL(name, drizzle), "utf8"));
  }, 120_000);
  afterAll(async () => { await db.close(); });

  function recording(seen: string[]): Queryable {
    return { query: async (text, params) => { seen.push(text.replace(/\s+/g, " ").trim()); return db.query(text, params) as never; } };
  }

  it("counts inside one read-only transaction and prints only the count", async () => {
    const seen: string[] = [];
    const lines: string[] = [];
    expect(await countCriteria(recording(seen), now, (line) => lines.push(line))).toBe(0);
    expect(seen[0]).toBe("BEGIN");
    expect(seen[1]).toBe("SET TRANSACTION READ ONLY");
    expect(seen.at(-1)).toBe("ROLLBACK");
    expect(seen.filter((text) => !/^(BEGIN|SET TRANSACTION READ ONLY|SET LOCAL (statement|lock)_timeout .*|ROLLBACK)$/.test(text)))
      .toEqual(["select count(*)::int as n from public.criteria"]);
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { schemaVersion: 1, database: "shared-neon", checkedAt: "2026-11-28T12:00:00.000Z", rowCount: 0 },
    ]);
  });

  it("still prints the count but fails the rollout gate when rows remain, without any rule text", async () => {
    const userId = "inventory-user";
    await db.query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, '', 'inventory@example.com', true, now(), now())`, [userId]);
    const search = await db.query<{ id: string }>(`insert into searches (name, owner_user_id) values ('Inventory', $1) returning id`, [userId]);
    await db.query(`insert into criteria (search_id, polarity, field, operator, value, position, created_by_user_id)
      values ($1, 'must_have', 'city', 'eq', $2::jsonb, 0, $3)`, [search.rows[0]!.id, JSON.stringify({ value: secretRule }), userId]);
    const lines: string[] = [];
    expect(await countCriteria(recording([]), now, (line) => lines.push(line))).toBe(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ rowCount: 1 });
    expect(lines.join("\n")).not.toContain(secretRule);
    expect(lines.join("\n")).not.toContain("inventory@example.com");
  });

  it("the deploy gate exits 0 when the table is empty and 2 when rows remain", async () => {
    await db.query("delete from criteria");
    const local = () => ({ connect: async () => undefined, end: async () => undefined, query: (text: string, params?: unknown[]) => db.query(text, params) as never });
    const env = { DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:5432/fixture" };
    const empty: string[] = [];
    expect(await inventoryMain({ args: [], env, log: (l) => empty.push(l), connection: local })).toBe(0);
    expect(JSON.parse(empty[0]!)).toMatchObject({ rowCount: 0 });
    expect(empty).toHaveLength(1);

    const userId = "gate-user";
    await db.query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, '', 'gate@example.com', true, now(), now()) on conflict do nothing`, [userId]);
    const search = await db.query<{ id: string }>(`insert into searches (name, owner_user_id) values ('Gate', $1) returning id`, [userId]);
    await db.query(`insert into criteria (search_id, polarity, field, operator, value, position, created_by_user_id) values ($1, 'must_have', 'beds', 'gte', '{"value": 3}'::jsonb, 0, $2)`, [search.rows[0]!.id, userId]);
    const remaining: string[] = [];
    expect(await inventoryMain({ args: [], env, log: (l) => remaining.push(l), connection: local })).toBe(2);
    expect(JSON.parse(remaining[0]!)).toMatchObject({ rowCount: 1 });
    expect(remaining[1]).toMatch(/^STOP: 1 legacy criteria rows remain\. Do not deploy RLT-33 Step A/);
  });

  it("rolls back when the count fails", async () => {
    const seen: string[] = [];
    const failing: Queryable = { query: async (text) => { seen.push(text); if (text.includes("count")) throw Object.assign(new Error("host private-host"), { code: "57014" }); return { rows: [] }; } };
    await expect(countCriteria(failing, now, () => undefined)).rejects.toThrow();
    expect(seen.at(-1)).toBe("ROLLBACK");
  });

  it("refuses missing, malformed and pooled targets and prints no connection text", async () => {
    expect(refuseTarget(undefined)).toMatch(/explicit DATABASE_URL/);
    expect(refuseTarget("private-connection-text")).toMatch(/explicit PostgreSQL URL/);
    expect(refuseTarget("postgresql://u:p@ep-private-pooler.neon.tech/db")).toMatch(/-pooler/);
    expect(refuseTarget("postgresql://u:p@direct.neon.tech/db?host=ep-x-pooler.neon.tech")).toMatch(/-pooler/);
    expect(refuseTarget("postgresql://u:p@ep-private.neon.tech/db")).toBeUndefined();
    const lines: string[] = [];
    expect(await inventoryMain({ args: ["--delete"], env: { DATABASE_URL: "postgresql://private-user:private-password@127.0.0.1:1/private-db" }, log: (l) => lines.push(l) })).toBe(1);
    expect(await inventoryMain({ args: [], env: { DATABASE_URL: "postgresql://private-user:private-password@127.0.0.1:1/private-db" }, log: (l) => lines.push(l) })).toBe(1);
    expect(lines.at(-1)).toMatch(/^Criteria inventory failed \(code [A-Z0-9_]+\)/);
    expect(lines.join("\n")).not.toMatch(/private/);
  });
});
