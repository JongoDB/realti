import "server-only";
import type { PropertyFactSource, SourceResult } from "../model";
import { radonDataSchema, radonDatasetVersion } from "../radon-data";

export const loadRadon: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  if (!context.countyFips) return { status: "missing", reason: "no_context", facts: {} };
  const raw = await deps.datasets("epa.radon");
  if (raw === null || raw === undefined) return { status: "missing", reason: "no_dataset", facts: {} };
  const dataset = radonDataSchema.parse(raw);
  const row = dataset.rows.find(row => row.countyFips === context.countyFips);
  if (!row) return { status: "missing", reason: "no_match", facts: {} };
  return { status: "ready", facts: { "radon.zone": { key: "radon.zone", value: row.zone, provenance: {
    publisher: "EPA Map of Radon Zones", sourceUrl: "https://www.epa.gov/radon/epa-map-radon-zones-0", sourceRecordId: row.countyFips,
    area: { kind: "county", id: row.countyFips, name: context.countyName }, period: { value: dataset.manifest.modelPeriod, precision: "year" },
    datasetVersion: radonDatasetVersion(dataset.manifest), modeled: true, retrievedAt: dataset.manifest.verifiedAt,
  } } } };
};
