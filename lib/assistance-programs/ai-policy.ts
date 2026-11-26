import "server-only";
import { catalogSources, loadAssistanceCatalogsStrict, type AssistanceCatalog } from "./catalog";

export type AssistanceAIExclusions = { available: boolean; sourceIds: ReadonlySet<string>; canonicalUrls: ReadonlySet<string> };

// Catalog references remain human-reviewed data even after snapshot retention
// is approved. Neither a new registry ID nor approved rights grants AI use.
export function assistanceAIExclusions(catalogs?: readonly AssistanceCatalog[]): AssistanceAIExclusions {
  try {
    const inventory = catalogs ?? loadAssistanceCatalogsStrict();
    if (!inventory.length) throw new Error("assistance_catalog_unavailable");
    const sources = inventory.flatMap(catalogSources);
    return { available: true, sourceIds: new Set(sources.map(source => source.rulesSourceId)),
      canonicalUrls: new Set(sources.map(source => new URL(source.url).href)) };
  } catch {
    // Without the inventory, no registry identity can be proved outside it.
    return { available: false, sourceIds: new Set(), canonicalUrls: new Set() };
  }
}

export function isAssistanceReferenceOnly(exclusions: AssistanceAIExclusions, source: { sourceId: string; canonicalUrl: string }): boolean {
  if (!exclusions.available) return true;
  if (exclusions.sourceIds.has(source.sourceId)) return true;
  try { return exclusions.canonicalUrls.has(new URL(source.canonicalUrl).href); }
  catch { return false; } // Normal RULES URL validation still rejects invalid evidence.
}
