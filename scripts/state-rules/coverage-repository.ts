import { emptyFacts } from "../../lib/jurisdictions/model";
import type { Citation } from "../../lib/state-rules/model";
import { readImportedRuleState } from "../../lib/state-rules/packs";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { ruleCitations, snapshotEvidence } from "../../lib/state-rules/review-evidence";
import type { CoverageSnapshot, InventoryDeal, InventoryHome, SourceEvidence } from "./coverage-report";

// Only inventory fields are projected. Addresses stay inside the repository /
// report boundary so currentJurisdictions can reject stale address-key matches.
const homeFields = ["id", "searchId", "addressLine", "city", "state", "zip", ...Object.keys(emptyFacts), "jurisdictionAddressKey", "jurisdictionLookup"];
const homeProjection = homeFields.map(field => `h.${field.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)} AS "${field}"`).join(",");

/** The caller supplies one dedicated connection; this function owns its read transaction. */
export async function readCoverageSnapshot(db: RulesConnection, now: Date): Promise<CoverageSnapshot> {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='30s'");
    const homes = (await db.query<InventoryHome>(`SELECT ${homeProjection}
      FROM homes h JOIN searches s ON s.id=h.search_id
      WHERE s.deletion_request_id IS NULL ORDER BY h.id`)).rows;
    const deals = (await db.query<InventoryDeal>(`SELECT d.id,p.search_id AS "searchId",d.home_id AS "homeId",d.status
      FROM deals d JOIN plans p ON p.id=d.plan_id JOIN searches s ON s.id=p.search_id
      WHERE s.deletion_request_id IS NULL AND d.status='under_contract' ORDER BY d.id`)).rows;
    const { packs, checks } = await readImportedRuleState(db);
    const referenced = new Map<string, Citation>();
    for (const pack of packs) {
      const citations = [
        ...pack.rules.flatMap(rule => ruleCitations(rule, pack)),
        ...pack.calendars.flatMap(calendar => calendar.citations),
        ...pack.countyTimeZones.flatMap(county => county.citations),
        ...pack.coverage.topics.flatMap(topic => topic.citations),
        ...pack.coverage.taxes.flatMap(tax => tax.citations),
      ];
      for (const citation of citations) referenced.set(`${citation.sourceId}:${citation.snapshotHash}`, citation);
    }
    const sourceEvidence: SourceEvidence[] = [];
    for (const [, citation] of [...referenced].sort(([a], [b]) => a.localeCompare(b))) {
      const evidence = await snapshotEvidence(db, citation.sourceId, citation.snapshotHash, now);
      sourceEvidence.push({ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash,
        current: evidence.ok && evidence.current, ...(!evidence.ok ? { reason: evidence.code } : {}) });
    }
    await db.query("COMMIT");
    return { homes, deals, packs, checks, sourceEvidence };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
