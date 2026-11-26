import { sql } from "drizzle-orm";
import type { AppDatabase } from "../../lib/db/client";

// Whole rows, deterministically sorted: row counts alone miss repairs and edits.
export async function writeLedger(db: AppDatabase): Promise<Record<string, unknown[]>> {
  // Authentication/session bookkeeping is intentionally outside this domain
  // ledger; all Plan, repair, audit, provider and notification state is inside.
  const tables = ["searches", "homes", "plans", "deals", "steps", "plan_step_origins", "plan_events", "memberships", "participants", "invitations",
    "documents", "document_grants", "step_documents", "search_changes", "notification_runtime", "notification_users", "notification_preferences",
    "notification_opportunities", "notification_deliveries", "notification_warning_observations", "notification_digest_items",
    "email_dispatches", "mail_attempts", "mail_suppressions", "mail_webhook_receipts", "rule_jobs", "rule_usage", "rule_sources", "rule_source_observations",
    "rule_source_snapshots", "rule_review_items", "rule_checks", "rule_status_events", "rule_status_projection", "rule_corrections",
    "property_fact_sources", "property_fact_area_data", "census_cooldown", "state_pack_releases", "state_rules", "state_rule_versions",
    "rule_version_sources", "rule_version_calendars", "rule_coverage", "state_readiness", "data_deletion_requests", "data_rights_runtime", "data_rights_cleanup_objects"];
  const entries = tables.flatMap(table => [sql`${table}::text`,
    sql`(select coalesce(jsonb_agg(to_jsonb(row) order by to_jsonb(row)::text),'[]'::jsonb) from ${sql.identifier(table)} row)`]);
  return (await db.execute<{ ledger: Record<string, unknown[]> }>(sql`select jsonb_build_object(${sql.join(entries, sql`, `)}) as ledger`)).rows[0].ledger;
}
