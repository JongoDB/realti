import { cashToCloseCopy as copy } from "../copy/cash-to-close";
import { sourceCheckWindow } from "../state-rules/freshness";
import { catalogSources, catalogSourceDependencies, geographicProgramRecords, type AssistanceCatalog, type AssistanceGeography, type CatalogSource } from "./catalog";
import type { AssistanceReferenceView } from "./types";
import type { ReferenceSourceView } from "../../components/realti/rule-source";

export type CatalogSourceState = {
  sourceId: string; rights: "unknown" | "members_only" | "public_government" | "permitted_public";
  health: string; intervalDays: number; lastSuccessAt: Date | string | null; nextDueAt: Date | string | null;
  latestHash: string | null;
  observation: { status: string; attemptedAt: string; snapshotHash: string | null } | null;
  job: { state: string; code: string | null; attemptedAt: string } | null;
};
export type CatalogSourceStatus = { disabled: boolean; overdue: boolean; needsReview: boolean };
const permitted = (rights: string) => rights === "public_government" || rights === "permitted_public";
const deferredCodes = new Set(["provider_account_unavailable", "provider_service_unavailable", "provider_http_429", "crawl_delay", "ingestion_busy", "rate_limited", "concurrency_limited", "stale_source", "live_disabled", "monthly_cap", "budget_exhausted", "billing_cooldown", "billing_or_job_pending"]);

export function catalogSourceStatus(source: CatalogSource, current: CatalogSourceState | undefined, now: Date, automationEnabled: boolean): CatalogSourceStatus {
  const today = now.toISOString().slice(0, 10);
  const humanReviewMissing = today > source.checkDueAt || source.checkedAt > today;
  const checkable = source.reviewedSnapshotHash !== null && permitted(source.rights) && !!current && permitted(current.rights);
  if (!checkable) return { disabled: true, overdue: false, needsReview: humanReviewMissing };
  const observationFailed = current.observation?.status === "failure" && current.observation.attemptedAt.slice(0, 10) >= source.checkedAt;
  const jobFailed = !!current.job && current.job.attemptedAt.slice(0, 10) >= source.checkedAt &&
    ["failed", "uncertain", "postponed"].includes(current.job.state) && !deferredCodes.has(current.job.code ?? "");
  const changed = current.latestHash !== null && current.latestHash !== source.reviewedSnapshotHash;
  return { disabled: !automationEnabled,
    overdue: automationEnabled && sourceCheckWindow(current, now).overdue,
    needsReview: humanReviewMissing || observationFailed || jobFailed || changed || ["failed", "blocked"].includes(current.health),
  };
}

export function catalogStatuses(catalog: AssistanceCatalog, current: readonly CatalogSourceState[], now: Date, automationEnabled: boolean) {
  const states = new Map(current.map(value => [value.sourceId, value]));
  const references = catalogSources(catalog);
  const statuses = new Map(references.map(source => [source.rulesSourceId, catalogSourceStatus(source, states.get(source.rulesSourceId), now, automationEnabled)]));
  const groups = new Map<string, CatalogSource[]>();
  for (const source of references) if (source.mirrorGroup) groups.set(source.mirrorGroup, [...groups.get(source.mirrorGroup) ?? [], source]);
  for (const group of groups.values()) {
    const hashes = group.map(source => {
      const state = states.get(source.rulesSourceId);
      return source.reviewedSnapshotHash && permitted(source.rights) && state && permitted(state.rights) ? state.latestHash : null;
    }).filter((value): value is string => value !== null);
    if (new Set(hashes).size > 1) for (const source of group) statuses.get(source.rulesSourceId)!.needsReview = true;
  }
  return statuses;
}

export type AssistanceReferenceInput = {
  catalog: AssistanceCatalog | null; state: string | null; countyFips: string | null; hasHome: boolean;
  now: Date; automationEnabled: boolean; sources?: readonly CatalogSourceState[];
  geography?: AssistanceGeography;
};
export function projectAssistanceReference(input: AssistanceReferenceInput): AssistanceReferenceView {
  const { catalog, state, countyFips, hasHome, now, automationEnabled } = input;
  const empty: AssistanceReferenceView = { state, noHome: !hasHome, eligibilityNotice: null, agencyLabel: null,
    automation: "disabled", county: null, programs: [], notices: [] };
  if (!hasHome) return empty;
  if (!catalog || catalog.state !== state) return { ...empty, notices: [copy.programMissing] };
  const records = geographicProgramRecords(catalog, state, countyFips, input.geography);
  const row = catalog.countyLimits.find(value => value.countyFips === countyFips);
  const agencyLabel = catalog.records.find(record => record.kind !== "directory")?.agencyLabel ?? catalog.records[0]?.agencyLabel ?? row?.sources[0]?.publisher ?? catalog.countyLimits[0]?.sources[0]?.publisher ?? null;
  const statuses = catalogStatuses(catalog, input.sources ?? [], now, automationEnabled);
  const usedSources = catalogSourceDependencies(catalog, [...records, ...(row ? [row] : [])].flatMap(item => item.sources.map(source => source.rulesSourceId)));
  const allStatuses = usedSources.map(source => statuses.get(source.rulesSourceId)!);
  const automation = !allStatuses.length || allStatuses.some(value => value.disabled) ? "disabled" : allStatuses.some(value => value.overdue) ? "overdue" : "current";
  const needsReview = (sources: readonly CatalogSource[]) => sources.some(source => statuses.get(source.rulesSourceId)?.needsReview);
  const sourceView = (source: CatalogSource): ReferenceSourceView => {
    const status = statuses.get(source.rulesSourceId)!;
    return { kind: "reference", url: source.url, publisher: source.publisher, locator: source.locator,
      sourcePeriod: source.sourcePeriod, effectiveOn: source.effectiveFrom, checkedAt: source.checkedAt,
      warnings: [status.needsReview ? copy.recheckFor(agencyLabel ?? source.publisher) : null,
        status.disabled ? copy.automationDisabled : status.overdue ? copy.automationOverdue : null].filter((value): value is string => value !== null),
      available: true, askRole: "lender" };
  };
  const county = row ? {
    countyFips: row.countyFips, name: row.name,
    limits: row.effectiveFrom && row.sourcePeriod && !needsReview(row.sources) ? {
      purchasePriceLimitCents: row.purchasePriceLimitCents,
      incomeLimitOneTwoCents: row.incomeLimitOneTwoCents, incomeLimitThreePlusCents: row.incomeLimitThreePlusCents,
    } : null,
    effectiveFrom: row.effectiveFrom, checkedAt: row.checkedAt,
    qualifications: row.qualifications, sources: row.sources.map(sourceView),
  } : null;
  return { ...empty, agencyLabel, automation, county,
    eligibilityNotice: catalog.records.some(record => record.kind !== "directory") && agencyLabel ? copy.eligibilityNotice(agencyLabel) : null,
    programs: records.map(record => {
      const stale = record.kind !== "directory" && needsReview(record.sources);
      return { id: record.id, name: record.name, kind: record.kind, url: record.url,
        fallbackUrl: stale || (record.kind === "directory" && record.fallbackUrl === record.url) ? record.fallbackUrl : null,
        summary: stale ? null : record.summary, publicCriteria: stale ? [] : record.publicCriteria, stale,
        sources: record.sources.map(sourceView) };
    }),
    notices: [],
  };
}
