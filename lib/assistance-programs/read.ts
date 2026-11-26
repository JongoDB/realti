import "server-only";
import { sql } from "drizzle-orm";
import { currentJurisdictions } from "../jurisdictions/model";
import type { DomainTx } from "../plans/commands";
import { liveFirecrawl } from "../state-rules/jobs";
import { catalogSourceDependencies, geographicProgramRecords, loadAssistanceCatalog } from "./catalog";
import { projectAssistanceReference, type CatalogSourceState } from "./reference";

type Reader = Pick<DomainTx, "execute">;
type ReferenceHome = Parameters<typeof currentJurisdictions>[0];

// These are source-check metadata, never source text, review candidates, or
// household facts. The caller has already passed its CORE/owner read guard.
export async function readCatalogSourceStates(db: Reader, sourceIds: readonly string[]): Promise<CatalogSourceState[]> {
  if (!sourceIds.length) return [];
  const result = await db.execute<CatalogSourceState>(sql`
    SELECT s.source_id AS "sourceId",s.rights,s.health,s.interval_days AS "intervalDays",
      s.last_success_at AS "lastSuccessAt",s.next_due_at AS "nextDueAt",
      (SELECT o.snapshot_hash FROM rule_source_observations o WHERE o.source_id=s.source_id AND o.status='success'
        ORDER BY o.attempted_at DESC,o.id DESC LIMIT 1) AS "latestHash",
      (SELECT jsonb_build_object('status',o.status,'attemptedAt',o.attempted_at,'snapshotHash',o.snapshot_hash)
        FROM rule_source_observations o WHERE o.source_id=s.source_id AND o.status IN ('success','failure')
        ORDER BY o.attempted_at DESC,o.id DESC LIMIT 1) AS observation,
      (SELECT jsonb_build_object('state',j.state,'code',j.error_code,'attemptedAt',coalesce(j.started_at,j.created_at))
        FROM rule_jobs j WHERE j.source_id=s.source_id AND j.job_type='ingest'
        ORDER BY coalesce(j.started_at,j.created_at) DESC,j.id DESC LIMIT 1) AS job
    FROM rule_sources s WHERE s.source_id IN (${sql.join([...new Set(sourceIds)].map(id => sql`${id}`), sql`,`)})`);
  return result.rows;
}

export async function readAssistanceForHome(db: Reader, home: ReferenceHome | null, now: Date) {
  const geography = home ? currentJurisdictions(home) : null;
  const resolved = geography && ["resolved", "partial"].includes(geography.lookup?.status ?? "") &&
    !!geography.lookup?.resolvedAt && Number.isFinite(Date.parse(geography.lookup.resolvedAt));
  const state = resolved ? geography.jurisdictionState : null;
  const countyFips = resolved ? geography.countyFips : null;
  // Public jurisdiction identifiers select reference scope. No targeted-area
  // exception, household category, or eligibility result is inferred.
  const publicGeography = resolved ? { countySubdivisionGeoid: geography.countySubdivisionGeoid,
    placeGeoid: geography.placeGeoid, schoolDistrictGeoid: geography.unifiedSchoolDistrictGeoid,
    elementarySchoolDistrictGeoid: geography.elementarySchoolDistrictGeoid,
    secondarySchoolDistrictGeoid: geography.secondarySchoolDistrictGeoid, tractGeoid: geography.censusTractGeoid } : {};
  const catalog = loadAssistanceCatalog(state);
  const records = catalog ? geographicProgramRecords(catalog, state, countyFips, publicGeography) : [];
  const county = catalog?.countyLimits.find(row => row.countyFips === countyFips);
  const dependencies = catalog ? catalogSourceDependencies(catalog, [...records, ...(county ? [county] : [])].flatMap(record => record.sources.map(source => source.rulesSourceId))) : [];
  // Pending baselines cannot be compared to ingestion hashes. Their public
  // references work without provisioning sources or querying snapshot bodies.
  const sourceIds = dependencies.filter(source => source.reviewedSnapshotHash !== null && source.rights !== "unknown").map(source => source.rulesSourceId);
  const sources = await readCatalogSourceStates(db, sourceIds);
  return projectAssistanceReference({ catalog, state, countyFips, geography: publicGeography, hasHome: home !== null, now, sources,
    automationEnabled: liveFirecrawl(process.env).enabled });
}
