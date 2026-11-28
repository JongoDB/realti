import { sql, type SQL } from "drizzle-orm";
import { eraseAccountCorrections } from "./account-corrections";

// Closed registry: every scoped table shipped at RLT-140 has an explicit stage.
// Public catalogs, auth, and global provider accounting are deliberately excluded.
const homeScope = (id: string) => sql`home_id in (select id from homes where search_id = ${id}::uuid)`;
const planScope = (id: string) => sql`plan_id in (select id from plans where search_id = ${id}::uuid)`;
const searchScope = (id: string) => sql`search_id = ${id}::uuid`;
const documentScope = (id: string) => sql`document_id in (select id from documents where ${planScope(id)})`;
const stepScope = (id: string) => sql`step_id in (select id from steps where ${planScope(id)})`;
const participantScope = (id: string) => sql`deal_id in (select id from deals where ${planScope(id)})`;
export type ErasureStage = {
  name: string; table: string; key: string; scope: (id: string) => SQL;
  mode?: "adopt" | "manifest_photo" | "manifest_upload" | "manifest_document" | "retire" | "unassign" | "mail" | "clear_event_parents";
};
const stage = (table: string, scope: (id: string) => SQL, key = "id"): ErasureStage => ({ name: `erase_${table}`, table, scope, key });
export const erasureStages: readonly ErasureStage[] = [
  { name: "adopt_output_manifests", table: "data_rights_cleanup_objects", key: "id", scope: id => sql`search_id_snapshot = ${id}::uuid and request_id is null and state = 'cleanup_pending'`, mode: "adopt" },
  { name: "manifest_photos", table: "photos", key: "id", scope: homeScope, mode: "manifest_photo" },
  { name: "manifest_uploads", table: "photo_uploads", key: "id", scope: homeScope, mode: "manifest_upload" },
  { name: "manifest_documents", table: "documents", key: "id", scope: planScope, mode: "manifest_document" },
  { name: "retire_participants", table: "participants", key: "id", scope: participantScope, mode: "retire" },
  { name: "clear_assignments", table: "steps", key: "id", scope: id => sql`${planScope(id)} and status <> 'done'`, mode: "unassign" },
  { name: "unlink_mail_attempts", table: "mail_attempts", key: "id", scope: id => sql`envelope_id in (select id from notification_deliveries where ${searchScope(id)})`, mode: "mail" },
  stage("notification_digest_items", searchScope, "search_id::text || '::' || user_id || '::' || source || '::' || event_id::text"),
  stage("notification_warning_observations", stepScope, "step_id::text || ':' || warning_kind"),
  stage("search_changes", searchScope),
  stage("notification_opportunities", searchScope),
  stage("notification_deliveries", searchScope),
  stage("notification_preferences", searchScope),
  stage("document_grants", documentScope, "document_id::text || ':' || participant_id::text"),
  stage("step_documents", id => sql`(${documentScope(id)} or ${stepScope(id)})`, "step_id::text || ':' || document_id::text"),
  // RLT-60a (docs/specs/documents.md § Data, disposal and TRUST seams). File references go with their
  // Document. Upload intents carry the uploader, so they go with the Plan. Stored objects and the DOCS
  // storage ledger hold only opaque ids and survive for disposal; bytes of an intent erased before
  // verification are disposed of by the owner's reconciler (60a-3), which enumerates DOCS paths.
  stage("document_files", documentScope, "document_id"),
  stage("document_uploads", planScope),
  stage("plan_step_origins", planScope, "step_id"),
  // Break the self-FK first so deleting a parent cannot update an unbounded
  // number of surviving events through ON DELETE SET NULL.
  { name: "clear_event_parents", table: "plan_events", key: "id", scope: id => sql`${planScope(id)} and parent_event_id is not null`, mode: "clear_event_parents" },
  stage("plan_events", planScope),
  stage("steps", planScope),
  stage("documents", planScope),
  stage("participants", participantScope),
  stage("deals", planScope),
  stage("plans", searchScope),
  stage("offer_intent_events", id => sql`offer_intent_id in (select id from offer_intents where (${homeScope(id)} or ${searchScope(id)}))`),
  stage("offer_intents", id => sql`(${homeScope(id)} or ${searchScope(id)})`),
  stage("votes", homeScope, "home_id::text || ':' || user_id"),
  stage("household_notes", homeScope),
  stage("comments", homeScope),
  stage("photos", homeScope),
  stage("photo_uploads", homeScope),
  // Cached household facts were not individually named in TRUST's inventory.
  stage("property_fact_sources", homeScope, "home_id::text || ':' || source_id"),
  stage("homes", searchScope),
  stage("criteria", searchScope),
  stage("invitations", searchScope),
  stage("memberships", searchScope),
];
export const erasedScopeTables = [...new Set(erasureStages.filter(stage => stage.mode !== "adopt").map(stage => stage.table))];
export function stageKey(stage: ErasureStage) { return sql.raw(`(${stage.key})::text COLLATE "C"`); }

// Registered for RLT-71's future account phase only. Search erasure deliberately
// does not iterate these steps: shared corrections have no household scope.
// Each account stage joins the caller's open transaction and never commits it.
export const accountErasureSteps = [
  { table: "rule_corrections", phase: "account_cleanup", apply: eraseAccountCorrections },
] as const;
