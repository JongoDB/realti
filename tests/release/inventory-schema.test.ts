import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, test } from "vitest";
import {
  applyScripts, errorCode, expectedObjects, inventory, main, migrationFiles, refuseTarget, report, type Queryable,
} from "../../scripts/release/inventory-schema.ts";

// docs/releases/v0.2.0.md § 2. The database is a disposable in-memory PGlite.
const drizzle = new URL("../../drizzle/", import.meta.url);
const allMigrations = readdirSync(drizzle).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort();
const sql = (name: string) => readFileSync(new URL(name, drizzle), "utf8");

async function databaseThrough(last: string) {
  const db = new PGlite();
  for (const name of allMigrations.filter((n) => n.slice(0, 4) <= last)) await db.exec(sql(name));
  return db;
}
const statuses = (result: Awaited<ReturnType<typeof inventory>>) =>
  Object.fromEntries(result.migrations.map((m) => [m.migration, m.status]));

describe("docs/releases/v0.2.0.md: schema inventory", () => {
  const dbs: PGlite[] = [];
  let baseline: PGlite, through0018: PGlite, full: PGlite;
  beforeAll(async () => {
    [baseline, through0018, full] = await Promise.all([databaseThrough("0010"), databaseThrough("0018"), databaseThrough("0024")]);
    dbs.push(baseline, through0018, full);
  }, 120_000);
  afterAll(async () => { await Promise.all(dbs.map((db) => db.close())); });

  test("every apply script and every migration from 0011 is covered once, in numeric order", () => {
    const scripts = readdirSync(new URL("../../scripts/", import.meta.url))
      .filter((n) => /^apply-.*-schema\.ts$/.test(n)).map((n) => `scripts/${n}`).sort();
    assert.equal(applyScripts.length, 13);
    assert.deepEqual(applyScripts.map((s) => s.script).sort(), scripts);
    assert.deepEqual(applyScripts.flatMap((s) => s.migrations), migrationFiles().map((f) => f.slice(0, 4)));
    const dryRun = readFileSync(new URL("../../scripts/release/dry-run-schema.ts", import.meta.url), "utf8");
    assert.deepEqual([...dryRun.matchAll(/"(scripts\/apply-[a-z-]+-schema\.ts)"/g)].map((m) => m[1]), applyScripts.map((s) => s.script));
  });

  test("parses named objects from each migration", () => {
    for (const file of migrationFiles()) assert.ok(expectedObjects(sql(file)).length > 0, file);
    assert.deepEqual(expectedObjects(sql(migrationFiles().find((f) => f.startsWith("0013"))!)), [
      { kind: "function", name: "revoke_membership_deal_access" },
      { kind: "trigger", table: "memberships", name: "memberships_deal_access_revoke" },
    ]);
    assert.deepEqual(expectedObjects(sql(migrationFiles().find((f) => f.startsWith("0020"))!)).map((o) => `${o.kind} ${o.name} ${!!o.dropped}`).sort(), [
      "constraint searches_owner_user_id_unique true",
      "index invitations_inviter_created_idx false",
      "index searches_owner_user_id_idx false",
    ]);
  });

  test("a v0.1.0 baseline (0000–0010) reports every migration and script absent", async () => {
    const result = await inventory(baseline);
    assert.ok(Object.values(statuses(result)).every((s) => s === "absent"), JSON.stringify(statuses(result)));
    assert.ok(result.scripts.every((s) => s.status === "absent"));
    assert.equal(report(result, () => undefined), 0);
  });

  test("through 0018 reports 0011–0018 present and 0019–0024 absent", async () => {
    const result = await inventory(through0018);
    for (const [migration, status] of Object.entries(statuses(result))) assert.equal(status, migration <= "0018" ? "present" : "absent", migration);
    assert.equal(result.scripts.find((s) => s.script.endsWith("apply-deal-schema.ts"))!.status, "present");
  });

  test("a fully migrated database reports everything present and exits 0", async () => {
    const result = await inventory(full);
    assert.ok(Object.values(statuses(result)).every((s) => s === "present"), JSON.stringify(result.migrations.filter((m) => m.status !== "present")));
    const lines: string[] = [];
    assert.equal(report(result, (l) => lines.push(l)), 0);
    assert.match(lines.at(-1)!, /No partial migrations/);
  });

  test("a half-installed migration is partial, names the missing objects and exits 2", async () => {
    const db = await databaseThrough("0018");
    dbs.push(db);
    await db.exec('DROP INDEX "plan_events_plan_time_idx"; DROP TRIGGER memberships_deal_access_revoke ON public.memberships;');
    const result = await inventory(db);
    const partial = result.migrations.filter((m) => m.status === "partial");
    assert.deepEqual(partial.map((m) => m.migration), ["0013", "0017"]);
    assert.deepEqual(partial.find((m) => m.migration === "0017")!.missing, ["index plan_events_plan_time_idx"]);
    assert.equal(result.scripts.find((s) => s.script.endsWith("apply-deal-schema.ts"))!.status, "partial");
    const lines: string[] = [];
    assert.equal(report(result, (l) => lines.push(l)), 2);
    assert.match(lines.at(-1)!, /^STOP: partial 0013, 0017\./);
  });

  test("runs only catalog reads inside one read-only transaction that rolls back", async () => {
    const seen: string[] = [];
    const recording: Queryable = { query: async (text, params) => { seen.push(text.replace(/\s+/g, " ").trim()); return full.query(text, params); } };
    await inventory(recording);
    assert.deepEqual(seen.slice(0, 2), ["BEGIN", "SET TRANSACTION READ ONLY"]);
    assert.equal(seen.at(-1), "ROLLBACK");
    for (const text of seen.slice(2, -1)) {
      assert.match(text, /^(SET LOCAL (statement|lock)_timeout|SELECT )/, text);
      for (const [, relation] of text.matchAll(/\b(?:FROM|JOIN) ([a-z_.]+)/gi)) assert.match(relation, /^pg_catalog\./, text);
    }
    // The transaction really is read-only: a write inside it fails.
    await full.query("BEGIN");
    await full.query("SET TRANSACTION READ ONLY");
    await assert.rejects(full.query("CREATE TABLE inventory_write_probe (id int)"), /read-only/);
    await full.query("ROLLBACK");
  });

  test("rolls back when a catalog query fails", async () => {
    const seen: string[] = [];
    const failing: Queryable = { query: async (text) => { seen.push(text); if (text.includes("pg_attribute")) throw Object.assign(new Error("host secret-host"), { code: "57014" }); return { rows: [{ v: "170000", relname: "x", relkind: "r" }] }; } };
    await assert.rejects(inventory(failing));
    assert.equal(seen.at(-1), "ROLLBACK");
  });
});

describe("docs/releases/v0.2.0.md: inventory refusals print no connection text", () => {
  const secret = "postgresql://private-user:private-password@ep-private.neon.tech/private-db";
  test("refuses missing, malformed and pooled URLs before connecting", async () => {
    assert.match(refuseTarget(undefined)!, /explicit DATABASE_URL/);
    assert.match(refuseTarget("  ")!, /explicit DATABASE_URL/);
    assert.match(refuseTarget("private-connection-text")!, /explicit PostgreSQL URL/);
    for (const url of [
      "postgresql://u:p@ep-private-pooler.us-east-1.aws.neon.tech/db",
      "postgres://u:p@EP-PRIVATE-POOLER.neon.tech/db",
      "postgresql://u:p@direct.neon.tech/db?host=ep-private-pooler.neon.tech",
    ]) assert.match(refuseTarget(url)!, /-pooler/);
    assert.equal(refuseTarget(secret), undefined);
  });

  test("rejects arguments and reports only an error code on connection failure", async () => {
    const lines: string[] = [];
    assert.equal(await main({ args: ["--apply"], env: { DATABASE_URL: secret }, log: (l) => lines.push(l) }), 1);
    assert.equal(await main({ args: [], env: { DATABASE_URL: "postgresql://private-user:private-password@127.0.0.1:1/private-db" }, log: (l) => lines.push(l) }), 1);
    assert.match(lines.at(-1)!, /^Schema inventory failed \(code [A-Z0-9_]+\)/);
    assert.ok(!lines.join("\n").match(/private/));
    assert.equal(errorCode(Object.assign(new Error("x"), { code: "getaddrinfo ENOTFOUND private-host" })), "unknown");
    assert.equal(errorCode({ code: "28P01" }), "28P01");
  });
});
