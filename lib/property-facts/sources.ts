import "server-only";
import pa from "@/data/property-facts/registrations/PA.json";
import { mineSource } from "./adapters/pa/mine";
import { opaSource } from "./adapters/pa/opa";
import { permitsSource } from "./adapters/pa/permits";
import { violationsSource } from "./adapters/pa/violations";
import { registrationSchema, type FactKey, type PropertyFactSource, type PropertyFactsContext, type Registration, type SourceId } from "./model";
import { firmLayer, loadFlood } from "./adapters/flood";
import { loadNri } from "./adapters/nri";
import { loadWater, waterDatasetVersion } from "./adapters/water";
import { loadRadon } from "./adapters/radon";
import { loadWildfire } from "./adapters/wildfire";
import { wildfireDatasetVersion } from "./wildfire-data";
import wildfireMetadata from "../../data/property-facts/wildfire.manifest.json";
export const wildfireManifest = wildfireMetadata;
import { radonDatasetVersion } from "./radon-data";
import radonMetadata from "../../data/property-facts/radon.manifest.json";
export const radonManifest = radonMetadata;

export const DAY = 86_400_000;
export const SOURCE_TIMEOUT_MS = 3000;
export const CHAIN_TIMEOUT_MS = 24000;
export const LEASE_MS = 30000;
export const MAX_SOURCE_BYTES = 1024 * 1024;
export const MAX_FACT_BYTES = 32 * 1024;
export const MAX_CONCURRENT_REQUESTS = 2;
export const FAILURE_COOLDOWN_MS = DAY;
export const MIN_RATE_LIMIT_MS = 15 * 60 * 1000;
export const btsCatalog = {
  label: "BTS National Transportation Noise Map", url: "https://maps.dot.gov/BTS/NationalTransportationNoiseMap/",
  years: "Aviation/rail 2022; road 2023; map release 2026", verifiedAt: "2026-11-12",
};
export const reportCardCatalog: Readonly<Record<string, { label: string; url: string; verifiedAt: string }>> = {
  PA: { label: "Future Ready PA Index", url: "https://www.futurereadypa.org/", verifiedAt: "2026-11-12" },
  MD: { label: "Maryland Report Card", url: "https://reportcard.msde.maryland.gov/", verifiedAt: "2026-11-12" },
  NC: { label: "NC School Report Cards", url: "https://www.dpi.nc.gov/data-reports/school-report-cards", verifiedAt: "2026-11-12" },
};
const source = (id: SourceId, publisher: string, sourceUrl: string, input: PropertyFactSource["input"], factKeys: readonly FactKey[], refreshMs: number, queryUrl?: string): PropertyFactSource => ({
  id, publisher, sourceUrl, input, factKeys, refreshMs, schemaVersion: 1, datasetVersion: "rlt54-1", coverage: null, enabled: false, allowedUrls: queryUrl ? [queryUrl] : [],
  load: async () => ({ status: "missing", reason: "no_dataset", facts: {} }),
});
// No credentials or environment activation. RLT-51b supplies the FCC reduced adapters later.
export const nationalSources: readonly PropertyFactSource[] = [
  { ...source("fema.flood", "FEMA National Flood Hazard Layer", "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28", "point", ["flood.zone", "flood.sfha"], 30 * DAY, "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query"), enabled: true, datasetVersion: "nfhl-firm-1", allowedUrls: ["https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query", `${firmLayer}/query`], load: loadFlood },
  { ...source("fema.nri", "FEMA National Risk Index", "https://www.fema.gov/", "tract", ["nri.buildingLossRate"], 90 * DAY, "https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0/query"), enabled: true, datasetVersion: "nri-alr-valb-1", load: loadNri },
  { ...source("usfs.wildfire", "US Forest Service", "https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030", "county", ["wildfire.burnProbability"], 90 * DAY), enabled: true, datasetVersion: wildfireDatasetVersion(wildfireManifest), load: loadWildfire },
  { ...source("epa.radon", "EPA Map of Radon Zones", "https://www.epa.gov/radon/epa-map-radon-zones-0", "county", ["radon.zone"], 365 * DAY), enabled: true, datasetVersion: radonDatasetVersion(radonManifest), load: loadRadon },
  source("bts.noise", btsCatalog.label, btsCatalog.url, "national", ["noise.map"], 365 * DAY),
  { ...source("epa.water", "EPA Community Water System Service Areas", "https://www.epa.gov/ground-water-and-drinking-water/public-water-system-service-areas", "point", ["water.supply"], 90 * DAY, "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0/query"), enabled: true, datasetVersion: waterDatasetVersion, load: loadWater },
  source("fcc.fixed", "FCC National Broadband Map", "https://broadbandmap.fcc.gov/", "point", ["internet.providers"], 30 * DAY),
  source("fcc.mobile", "FCC National Broadband Map", "https://broadbandmap.fcc.gov/", "point", ["cell.providers"], 30 * DAY),
  source("regrid", "Regrid", "https://support.regrid.com/docs/schema-overview", "address", ["parcel.id", "parcel.area", "parcel.yearBuilt", "parcel.assessment", "parcel.tax"], 30 * DAY),
];
function parseRegistrations(registrations: readonly unknown[]): Registration[] {
  return registrations.flatMap(raw => {
    try {
      const parsed = registrationSchema.safeParse(raw);
      if (parsed.success) return [parsed.data];
    } catch {
      // Malformed values can also throw inside a custom schema refinement.
    }
    console.info(JSON.stringify({ status: "disabled", errorCode: "property_facts_registration_invalid" }));
    return [];
  });
}
// Invalid state data disables only that state's registrations; national facts remain.
export const optionalRegistrations: readonly Registration[] = parseRegistrations([pa]);
export const mineProgram = optionalRegistrations.flatMap(pack => pack.sources).find(source => source.id === "pa.mine")?.program;
export function sourceDisabled(source: PropertyFactSource): boolean {
  return !source.enabled || source.id === "regrid";
}
export function coverageMatches(coverage: PropertyFactSource["coverage"], context: PropertyFactsContext): boolean {
  return !coverage || coverage.state === context.state && (!coverage.countyFips || !!context.countyFips && coverage.countyFips.includes(context.countyFips)) && (!coverage.placeGeoids || !!context.placeGeoid && coverage.placeGeoids.includes(context.placeGeoid));
}
export function registeredSources(registrations: readonly unknown[] = optionalRegistrations): readonly PropertyFactSource[] {
  const adapters = { "pa.mine": mineSource, "pa.opa": opaSource, "pa.permits": permitsSource, "pa.violations": violationsSource };
  const extra = parseRegistrations(registrations).flatMap(pack => pack.sources.map(registration => adapters[registration.adapterId](registration)));
  return [...nationalSources, ...extra];
}
