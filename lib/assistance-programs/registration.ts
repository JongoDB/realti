import "server-only";
import { catalogSources, type AssistanceCatalog } from "./catalog";
import { validateSourceRegistration } from "../state-rules/source-rights";
import { registerSource } from "../state-rules/sources";
import { ingestionTransaction, type RulesConnection } from "../state-rules/persistence";
import type { Source } from "../state-rules/source-types";

export function pendingSourceRegistrations(catalog: AssistanceCatalog): Source[] {
  return catalogSources(catalog).filter(source => source.rights === "unknown" && source.reviewedSnapshotHash === null).map(source => {
    const url = new URL(source.url);
    return validateSourceRegistration({ sourceId: source.rulesSourceId, canonicalUrl: source.url,
      publisher: source.publisher, rights: "unknown",
      permissionNotes: "Public facts and links only. Full-text retention rights pending owner approval; no reviewed normalized snapshot supplied.",
      allowedHost: url.hostname, allowedPath: url.pathname, maxPdfPages: source.maxPdfPages ?? null, intervalDays: 30 });
  });
}

export async function registerPendingAssistanceSources(db: RulesConnection, catalog: AssistanceCatalog, apply = false) {
  const pending = pendingSourceRegistrations(catalog);
  const inspect = async () => {
    const missing: Source[] = [];
    let existing = 0;
    for (const source of pending) {
      const row = (await db.query<Source>(`SELECT source_id AS "sourceId",canonical_url AS "canonicalUrl",publisher,rights,
        permission_notes AS "permissionNotes",allowed_host AS "allowedHost",allowed_path AS "allowedPath",
        max_pdf_pages AS "maxPdfPages",interval_days AS "intervalDays" FROM rule_sources WHERE source_id=$1`, [source.sourceId])).rows[0];
      if (!row) missing.push(source);
      else {
        if ((Object.keys(source) as (keyof Source)[]).some(key => row[key] !== source[key])) throw new Error("assistance_registration_conflict");
        existing++;
      }
    }
    return { missing, existing };
  };
  if (!apply) { const plan = await inspect(); return { pending: pending.length, inserted: 0, existing: plan.existing }; }
  return ingestionTransaction(db, async () => {
    const plan = await inspect();
    for (const source of plan.missing) await registerSource(db, source);
    return { pending: pending.length, inserted: plan.missing.length, existing: plan.existing };
  });
}
