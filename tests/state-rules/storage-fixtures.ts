import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import tx from "../fixtures/state-packs/TX/1.json";
import { statePackSchema } from "../../lib/state-rules/model";

// Only isolated tests may turn this subset of the public-evidence fixture into
// import input. No pack is written to data/state-packs or a shared database.
export function publicPack() {
  return statePackSchema.parse({
    ...structuredClone(tx),
    fixtureOnly: false,
    rules: tx.rules.filter((r) => r.ruleId === "TX.forms.review"),
    sources: tx.sources.filter((s) => s.sourceId === "trec-forms"),
    calendars: [],
    countyTimeZones: [],
    coverage: { topics: [], taxes: [] },
  });
}
export async function historicalDatabase(before?: string) {
  return createTestDatabase({ before });
}
export const actorId = "rlt104-local-test-owner";
export async function resetStorage(db?: PGlite) {
  // Immutable-table triggers intentionally forbid TRUNCATE. A fresh clone also
  // discards fault-injection DDL without weakening those production guards.
  await db?.close();
  const fresh = await createTestDatabase();
  await fresh.query(
    `INSERT INTO public."user" (id,email,email_verified,created_at,updated_at) VALUES ($1,'owner@example.invalid',true,now(),now()) ON CONFLICT DO NOTHING`,
    [actorId],
  );
  return fresh;
}
