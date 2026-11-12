// Owner only, after reviewing the actual target schema. Never use db:migrate on the shared DB.
// node scripts/apply-deal-schema.ts [--apply] (explicit DATABASE_URL required to apply).
import {
  cli,
  executeMigration,
  inspectSchema,
  migrationSql,
  tableMigration,
  transaction,
  triggerMigration,
  type SqlConnection,
} from "./deal-schema-support.ts";

export async function applyDealSchema(db: SqlConnection, apply = false) {
  if (!apply)
    return { dryRun: true, migrations: [tableMigration, triggerMigration] };
  return transaction(db, async () => {
    const state = await inspectSchema(db, false);
    if (!state.tablesPresent && state.triggerPresent)
      throw new Error("Unexpected trigger without deal tables");
    if (!state.tablesPresent) await executeMigration(db, tableMigration);
    if (!state.triggerPresent) await executeMigration(db, triggerMigration);
    await inspectSchema(db, true);
    return {
      tablesApplied: !state.tablesPresent,
      triggerApplied: !state.triggerPresent,
    };
  });
}

await cli(
  import.meta.url,
  `${migrationSql(tableMigration)}\n${migrationSql(triggerMigration)}`,
  applyDealSchema,
);
