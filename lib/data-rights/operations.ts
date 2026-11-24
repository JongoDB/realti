import { sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import type { RulesConnection } from "../state-rules/persistence";

// Operational count only. Never join household/requester data or expose it to
// buyer views; the same query serves the worker and owner-run CLI summaries.
const quarantineCountSql = `select count(*)::integer as quarantined from public.data_deletion_requests
  where target_kind='search' and state in ('pending','erasing') and last_error='inventory'`;
export async function countQuarantinedRequests(db: Pick<AppDatabase,"execute"> | RulesConnection): Promise<number> {
  const result = "execute" in db
    ? await db.execute(sql.raw(quarantineCountSql))
    : await db.query<{ quarantined: number }>(quarantineCountSql);
  const count = Number(result.rows[0]?.quarantined);
  if (!Number.isSafeInteger(count) || count<0) throw new Error("Data rights inventory count unavailable");
  return count;
}
