import "server-only";
import type { DomainTx } from "../plans/commands";
import { catalogSources, catalogSourceDependencies, loadAssistanceCatalogs, type AssistanceCatalog } from "./catalog";
import { catalogStatuses } from "./reference";
import { readCatalogSourceStates } from "./read";

export type AssistanceSourceHealth = { disabled: boolean; overdue: boolean; needsReview: boolean };

// Owner read projection only: no repair, ingestion, status mutation, review
// item or rule confirmation. All evidence remains in the RULES source ledger.
export async function readAssistanceSourceHealth(db: Pick<DomainTx, "execute">, sourceIds: readonly string[], now: Date, automationEnabled: boolean, catalogs: readonly AssistanceCatalog[] = loadAssistanceCatalogs()) {
  const requested = new Set(sourceIds);
  const relevant = catalogs.filter(catalog => catalogSources(catalog).some(source => requested.has(source.rulesSourceId)));
  const dependencies = [...new Set(relevant.flatMap(catalog => catalogSourceDependencies(catalog, sourceIds).map(source => source.rulesSourceId)))];
  const states = await readCatalogSourceStates(db, dependencies);
  const health = new Map<string, AssistanceSourceHealth>();
  for (const catalog of relevant) for (const [sourceId, status] of catalogStatuses(catalog, states, now, automationEnabled)) {
    if (!requested.has(sourceId)) continue;
    const previous = health.get(sourceId);
    health.set(sourceId, previous ? { disabled: previous.disabled && status.disabled,
      overdue: previous.overdue || status.overdue, needsReview: previous.needsReview || status.needsReview } : status);
  }
  return health;
}
