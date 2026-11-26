import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { parseAssistanceCatalog } from "@/lib/assistance-programs/catalog";
import { historicalDatabase } from "../state-rules/storage-fixtures";
let db: PGlite;
async function api() {
  const path = "../../lib/assistance-programs/registration";
  const loaded = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(loaded.registerPendingAssistanceSources).toBeTypeOf("function");
  return loaded as { registerPendingAssistanceSources: (db: PGlite, input: ReturnType<typeof parseAssistanceCatalog>, apply?: boolean) => Promise<{ pending: number; inserted: number; existing: number }> };
}
describe("docs/specs/cash-to-close.md — rights-pending source setup", () => {
  beforeEach(async () => { db = await historicalDatabase(); });
  afterEach(async () => { await db?.close(); });
  it("dry-runs registration by default and applies eight independent pending identities without observations or jobs", async () => {
    const { registerPendingAssistanceSources: register } = await api();
    const catalog = parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
    expect(await register(db, catalog)).toEqual({ pending: 8, inserted: 0, existing: 0 });
    expect((await db.query("SELECT source_id FROM rule_sources")).rows).toEqual([]);
    expect(await register(db, catalog, true)).toEqual({ pending: 8, inserted: 8, existing: 0 });
    const sources = (await db.query<{ canonical_url: string } & Record<string, unknown>>("SELECT source_id,canonical_url,rights,health,interval_days,last_success_at,last_attempt_at FROM rule_sources ORDER BY source_id")).rows;
    expect(sources).toHaveLength(8);
    for (const row of sources) expect(row).toMatchObject({ rights: "unknown", health: "unknown", interval_days: 30, last_success_at: null, last_attempt_at: null });
    expect(sources.filter(row => String(row.canonical_url).endsWith('/appendices/a.pdf'))).toHaveLength(2);
    expect(await register(db, catalog, true)).toEqual({ pending: 8, inserted: 0, existing: 8 });
    expect((await db.query("SELECT source_id,canonical_url,rights,health,interval_days,last_success_at,last_attempt_at FROM rule_sources ORDER BY source_id")).rows).toEqual(sources);
    for (const table of ["rule_source_snapshots", "rule_source_observations", "rule_jobs", "rule_usage"]) expect((await db.query(`SELECT count(*)::integer AS count FROM ${table}`)).rows).toEqual([{ count: 0 }]);
  });
});
