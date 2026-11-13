import "server-only";
import type { PropertyFactSource, SourceResult } from "../model";
import { wildfireDataSchema, wildfireDatasetVersion } from "../wildfire-data";

export const loadWildfire: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  if (!context.countyFips) return { status: "missing", reason: "no_context", facts: {} };
  const raw = await deps.datasets("usfs.wildfire");
  if (raw === null || raw === undefined) return { status: "missing", reason: "no_dataset", facts: {} };
  const dataset = wildfireDataSchema.parse(raw);
  const row = dataset.rows.find(row => row.countyFips === context.countyFips);
  if (!row || row.meanAnnualBurnProbability === null) return { status: "missing", reason: "no_match", facts: {} };
  return { status: "ready", facts: { "wildfire.burnProbability": { key: "wildfire.burnProbability", value: row.meanAnnualBurnProbability, provenance: {
    publisher: "US Forest Service", sourceUrl: "https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030", sourceRecordId: row.countyFips,
    area: { kind: "county", id: row.countyFips, name: context.countyName }, period: { value: dataset.manifest.modelPeriod, precision: "release" },
    datasetVersion: wildfireDatasetVersion(dataset.manifest), modeled: true, retrievedAt: dataset.manifest.verifiedAt,
  } } } };
};
