import "server-only";
import { catalogSources, loadAssistanceCatalogs, type AssistanceCatalog } from "./catalog";

export type AssistanceAIExclusions = { sourceIds: ReadonlySet<string>; canonicalUrls: ReadonlySet<string> };

// Catalog references remain human-reviewed data even after snapshot retention
// is approved. Neither a new registry ID nor approved rights grants AI use.
export function assistanceAIExclusions(catalogs: readonly AssistanceCatalog[] = loadAssistanceCatalogs()): AssistanceAIExclusions {
  const sources = catalogs.flatMap(catalogSources);
  return { sourceIds: new Set(sources.map(source => source.rulesSourceId)),
    canonicalUrls: new Set(sources.map(source => new URL(source.url).href)) };
}

export function isAssistanceReferenceOnly(exclusions: AssistanceAIExclusions, source: { sourceId: string; canonicalUrl: string }): boolean {
  if (exclusions.sourceIds.has(source.sourceId)) return true;
  try { return exclusions.canonicalUrls.has(new URL(source.canonicalUrl).href); }
  catch { return false; } // Normal RULES URL validation still rejects invalid evidence.
}
