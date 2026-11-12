// Optional owner-run optimization AFTER additive schema. No Deals inferred from offers.
import {
  cli,
  inspectSchema,
  transaction,
  type SqlConnection,
} from "./deal-schema-support.ts";

export const planBackfillSql = `insert into public.plans (search_id,created_at,updated_at)
  select id,created_at,created_at from public.searches
  on conflict (search_id) do nothing returning id`;

export async function backfillPlans(db: SqlConnection, apply = false) {
  if (!apply) return { dryRun: true, sql: planBackfillSql };
  return transaction(db, async () => {
    await inspectSchema(db, true);
    const { rows } = await db.query(planBackfillSql);
    return { inserted: rows.length };
  });
}

await cli(import.meta.url, planBackfillSql, backfillPlans);
