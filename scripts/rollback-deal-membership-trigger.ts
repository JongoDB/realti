// OWNER FAULT PATH ONLY: first disable/roll back EVERY new professional Deal entry point.
// App rollback leaves this trigger installed. Retain tables/data/completed revocations.
// Repair/revalidate revocation and reconcile the overlap before re-enabling access.
import {
  cli,
  inspectSchema,
  transaction,
  type SqlConnection,
} from "./deal-schema-support.ts";

export const rollbackSql = [
  "DROP TRIGGER IF EXISTS memberships_deal_access_revoke ON public.memberships",
  "DROP FUNCTION IF EXISTS public.revoke_membership_deal_access()",
];
export async function rollbackDealMembershipTrigger(
  db: SqlConnection,
  apply = false,
) {
  if (!apply) return { dryRun: true, sql: rollbackSql };
  return transaction(db, async () => {
    // A fault-path rollback must work even if unrelated new-table definitions drifted.
    await inspectSchema(db, false, false);
    for (const statement of rollbackSql) await db.query(statement);
    return { triggerRemoved: true };
  });
}

await cli(
  import.meta.url,
  rollbackSql.join(";\n"),
  rollbackDealMembershipTrigger,
);
