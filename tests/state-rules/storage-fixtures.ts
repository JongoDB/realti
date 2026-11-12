import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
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
  const db = new PGlite();
  for (const file of readdirSync("drizzle")
    .filter((n) => /^\d{4}_.*\.sql$/.test(n) && (!before || n < before))
    .sort())
    await db.exec(readFileSync(`drizzle/${file}`, "utf8"));
  return db;
}
export const actorId = "rlt104-local-test-owner";
export async function resetStorage(db: PGlite) {
  await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  for (const file of readdirSync("drizzle")
    .filter((n) => /^\d{4}_.*\.sql$/.test(n))
    .sort())
    await db.exec(readFileSync(`drizzle/${file}`, "utf8"));
  await db.query(
    `INSERT INTO public."user" (id,email,email_verified,created_at,updated_at) VALUES ($1,'owner@example.invalid',true,now(),now()) ON CONFLICT DO NOTHING`,
    [actorId],
  );
}
