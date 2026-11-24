import { sql } from "drizzle-orm";
import { getDb } from "../db/client";

function firstRow(result: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(result)) return result[0] as Record<string, unknown> | undefined;
  if (typeof result === "object" && result && "rows" in result) {
    const rows = (result as { rows: unknown }).rows;
    if (Array.isArray(rows)) return rows[0] as Record<string, unknown> | undefined;
  }
  return undefined;
}

async function countRelation(table: "homes" | "offer_intents", searchId: string) {
  const db = getDb();
  const relation = table === "homes" ? "public.homes" : "public.offer_intents";
  const present = await db.execute(sql`select to_regclass(${relation}) as reg`);
  // A relation that has not been migrated has no rows to count.
  if (firstRow(present)?.reg == null) return 0;
  const query =
    table === "homes"
      ? sql`select count(*)::int as n from "homes" where search_id = ${searchId}::uuid and exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`
      : sql`select count(*)::int as n from "offer_intents" where search_id = ${searchId}::uuid and status = 'sent' and exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`;
  const value = Number(firstRow(await db.execute(query))?.n);
  if (!Number.isInteger(value)) throw new Error(`count ${table} failed`);
  return value;
}

export function countHomes(searchId: string) {
  return countRelation("homes", searchId);
}

export function countSentIntents(searchId: string) {
  return countRelation("offer_intents", searchId);
}
