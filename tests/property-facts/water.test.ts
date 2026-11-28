import { describe, expect, it } from "vitest";
import { factsSchema, type PropertyFactsContext, type SourceDependencies } from "../../lib/property-facts/model";
import { propertyFactsDataset } from "../../lib/property-facts/datasets";
import { nationalSources } from "../../lib/property-facts/sources";
import { SourceFailure } from "../../lib/property-facts/transport";
import { propertyFactsEngineCopy as copy } from "../../lib/copy/property-facts";
import water from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-water.json";

// docs/specs/property-facts.md, EPA CWS row and § Live online adapters (RLT-51a).
const context: PropertyFactsContext = { situs: null, addressKey: "private", censusAddressKey: "private", state: "PA", stateFips: "42", point: { latitude: 39.9526, longitude: -75.1636 }, countyFips: "42101", countyName: "Philadelphia County", tractGeoid: "42101000500", countySubdivisionGeoid: null, placeGeoid: null, schoolDistricts: [] } as unknown as PropertyFactsContext;
const NOW = Date.parse("2026-11-28T12:00:00Z");
const layer = "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0";

async function api() {
  const path = "../../lib/property-facts/adapters/water";
  const loaded = await import(path).catch(() => ({})) as Partial<typeof import("../../lib/property-facts/adapters/water")>;
  expect(loaded.loadWater, "the EPA water adapter is exported").toBeTypeOf("function");
  return loaded as typeof import("../../lib/property-facts/adapters/water");
}
function deps(respond: (url: URL) => Response): { deps: SourceDependencies; urls: URL[] } {
  const urls: URL[] = [];
  return { urls, deps: { cachedFacts: async () => null, now: () => NOW, deadline: NOW + 3000, datasets: propertyFactsDataset, fetchImpl: async input => {
    const url = new URL(String(input)); urls.push(url); return respond(url);
  } } };
}
const attributes = water.response.features[0].attributes;
const system = (extra: Record<string, unknown> = {}) => ({ attributes: { ...attributes, ...extra } });

describe("docs/specs/property-facts.md › water failure is not well", () => {
  it("lists distinct community systems as likely public water, from one point query of the CWS layer", async () => {
    const { loadWater } = await api();
    const { deps: d, urls } = deps(() => Response.json({ features: [system(), system(), system({ PWSID: "PA1510002", PWS_Name: "SECOND SYSTEM", Model_Method: "Modeled", Original_Data_Created_Date: null })] }));
    const result = await loadWater(context, d);
    expect(result.status).toBe("ready");
    expect(result.facts["water.supply"]?.value).toEqual({ outcome: "likely_public", systems: [
      { pwsid: "PA1510001", name: "PHILADELPHIA WATER DEPARTMENT", providerType: "State Agency", modelMethod: null, createdDate: "2003-01-01" },
      { pwsid: "PA1510002", name: "SECOND SYSTEM", providerType: "State Agency", modelMethod: "Modeled", createdDate: null },
    ] });
    expect(result.facts["water.supply"]?.provenance).toMatchObject({ publisher: "EPA Community Water System Service Areas", sourceUrl: layer, area: { kind: "point" }, datasetVersion: "cws-2.1", modeled: true });
    expect(result.facts["water.supply"]?.provenance.period).toBeNull();
    expect(factsSchema.safeParse(result.facts).success).toBe(true);
    expect(urls).toHaveLength(1);
    expect(`${urls[0].origin}${urls[0].pathname}`).toBe(`${layer}/query`);
    expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ geometry: "-75.1636,39.9526", inSR: "4326", returnGeometry: "false", outFields: "PWSID,PWS_Name,Data_Provider_Type,Model_Method,Original_Data_Created_Date" });
  });

  it("calls a complete, successful, empty answer a likely private well", async () => {
    const { loadWater } = await api();
    const result = await loadWater(context, deps(() => Response.json({ features: [] })).deps);
    expect(result).toMatchObject({ status: "ready", facts: { "water.supply": { value: { outcome: "likely_private_well", systems: [] }, provenance: { period: null } } } });
    const one = await loadWater(context, deps(() => Response.json(water.response)).deps);
    expect(one.facts["water.supply"]?.provenance).toMatchObject({ sourceRecordId: "PA1510001", period: { value: "2003-01-01", precision: "day" } });
  });

  it.each([
    ["truncated", () => Response.json({ features: [], exceededTransferLimit: true })],
    ["HTTP error", () => Response.json({ features: [] }, { status: 500 })],
    ["provider error body", () => Response.json({ error: { code: 400 }, features: [] })],
    ["bad shape", () => Response.json({ features: [system({ PWSID: 42 })] })],
    ["blank system name", () => Response.json({ features: [system({ PWS_Name: "  " })] })],
    ["not an object", () => new Response("not json")],
  ])("never calls a failure a well: %s", async (_label, respond) => {
    const { loadWater } = await api();
    await expect(loadWater(context, deps(respond).deps)).rejects.toBeInstanceOf(Error);
    await expect(loadWater(context, deps(respond).deps)).rejects.not.toMatchObject({ status: "ready" });
  });

  it("refuses without a point and never fetches", async () => {
    const { loadWater } = await api();
    const { deps: d, urls } = deps(() => Response.json({ features: [] }));
    await expect(loadWater({ ...context, point: null } as PropertyFactsContext, d)).rejects.toBeInstanceOf(SourceFailure);
    expect(urls).toHaveLength(0);
  });

  it("is an enabled 90-day national source limited to the CWS query URL", () => {
    const source = nationalSources.find(item => item.id === "epa.water")!;
    expect(source).toMatchObject({ enabled: true, input: "point", factKeys: ["water.supply"], refreshMs: 90 * 86_400_000, datasetVersion: "cws-2.1", allowedUrls: [`${layer}/query`] });
  });

  it("the stored value accepts only the outcome with matching systems", () => {
    const provenance = { publisher: "EPA", sourceUrl: layer, sourceRecordId: null, area: { kind: "point", id: null, name: null }, period: null, datasetVersion: "cws-2.1", modeled: true, retrievedAt: new Date(NOW).toISOString() };
    const parse = (value: unknown) => factsSchema.safeParse({ "water.supply": { key: "water.supply", value, provenance } }).success;
    expect(parse({ outcome: "likely_private_well", systems: [] })).toBe(true);
    expect(parse({ outcome: "likely_private_well", systems: [{ pwsid: "PA1", name: "X", providerType: null, modelMethod: null, createdDate: null }] })).toBe(false);
    expect(parse({ outcome: "likely_public", systems: [] })).toBe(false);
    expect(parse("likely_public")).toBe(false);
    expect(copy.publicWater).toBe("Likely public water");
  });
});
