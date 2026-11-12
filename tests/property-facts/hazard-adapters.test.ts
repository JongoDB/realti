import { describe, expect, it } from "vitest";
import { floodPeriod, hasForbiddenKeys, type PropertyFactsContext, type SourceDependencies } from "../../lib/property-facts/model";
import { loadFlood, floodLayer, firmLayer } from "../../lib/property-facts/adapters/flood";
import { loadNri, nriLayer } from "../../lib/property-facts/adapters/nri";
import { loadRadon } from "../../lib/property-facts/adapters/radon";
import { propertyFactsDataset } from "../../lib/property-facts/datasets";
import zones from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-zones.json";
import panels from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-panels.json";
import nri from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-nri.json";

const context: PropertyFactsContext = { addressKey: "private", censusAddressKey: "private", state: "PA", stateFips: "42", point: { latitude: 39.9526, longitude: -75.1636 }, countyFips: "42101", countyName: "Philadelphia County", tractGeoid: "42101000500", placeGeoid: null, subdivisionGeoid: null, resolvedAt: null, benchmark: null, vintage: null, censusPending: false };
const NOW = Date.parse("2026-11-12T12:00:00Z");
function deps(zoneResponse: unknown = zones.response, panelResponse: unknown = panels.response, nriResponse: unknown = nri.response): SourceDependencies {
  return { now: () => NOW, datasets: propertyFactsDataset, fetchImpl: async input => {
    const url = new URL(String(input));
    expect(url.searchParams.get("returnGeometry")).toBe("false");
    if (String(input).startsWith(`${nriLayer}/query?`)) {
      expect(url.searchParams.get("where")).toBe("TRACTFIPS='42101000500'");
      expect(url.searchParams.get("outFields")).toBe("TRACTFIPS,NRI_VER,ALR_VALB");
      return Response.json(nriResponse);
    }
    expect(url.searchParams.get("geometry")).toBe("-75.1636,39.9526");
    expect(url.searchParams.get("inSR")).toBe("4326");
    expect(url.searchParams.get("resultRecordCount")).toBe("100");
    if (String(input).startsWith(`${floodLayer}/query?`)) {
      expect(url.searchParams.get("outFields")).toBe("FLD_ZONE,SFHA_TF,ZONE_SUBTY,DFIRM_ID,VERSION_ID,SOURCE_CIT");
      return Response.json(zoneResponse);
    }
    if (String(input).startsWith(`${firmLayer}/query?`)) {
      expect(url.searchParams.get("outFields")).toBe("DFIRM_ID,FIRM_PAN,EFF_DATE");
      return Response.json(panelResponse);
    }
    throw new Error("unknown fixture URL");
  } };
}
function floodRecords(result: Awaited<ReturnType<typeof loadFlood>>) {
  const value = result.facts["flood.zone"]?.value;
  if (!Array.isArray(value)) throw new Error("Expected flood records");
  return value;
}

describe("docs/specs/property-facts.md — flood and exact dated FIRM matches", () => {
  it("selects the City Hall DFIRM/date, deduplicating identical matching panels", async () => {
    const result = await loadFlood(context, deps(undefined, { features: [...panels.response.features, panels.response.features[1]] }));
    expect(result.status).toBe("ready");
    expect(floodRecords(result)).toEqual([{ dfirmId: "420757", zone: "X", sfha: false, subtype: "AREA OF MINIMAL FLOOD HAZARD", versionId: "1.1.1.0", sourceCitation: "420757_FIS1", panels: [{ panelId: "4207570183G", effectiveDate: "2007-01-17" }] }]);
  });
  it("requires an exact DFIRM identity without whitespace or case substitution", async () => {
    const result = await loadFlood(context, deps({ features: [{ attributes: { ...zones.response.features[0].attributes, DFIRM_ID: "420757 " } }] }));
    expect(result.status).toBe("partial");
    expect(floodRecords(result)[0].dfirmId).toBe("420757 ");
    expect(floodPeriod(floodRecords(result)[0])).toBeNull();
  });
  it.each(["missing", "unrelated", "ambiguous", "invalid", "malformed", "failure", "truncated"])("retains the zone with no as-of date for %s panels", async kind => {
    const matched = panels.response.features[1];
    const panelResponse = kind === "failure" ? { error: { message: "unavailable" } } : kind === "truncated" ? { features: [matched], exceededTransferLimit: true } : { features:
      kind === "missing" ? [] : kind === "unrelated" ? [panels.response.features[0]] : kind === "ambiguous" ? [matched, { attributes: { ...matched.attributes, FIRM_PAN: "4207570184G", EFF_DATE: 1577836800000 } }] : kind === "malformed" ? [{ attributes: { DFIRM_ID: "420757" } }] : [{ attributes: { ...matched.attributes, EFF_DATE: "not-a-date" } }],
    };
    const result = await loadFlood(context, deps(undefined, panelResponse));
    expect(result.status).toBe("partial");
    expect(floodRecords(result)[0].zone).toBe("X");
    expect(floodPeriod(floodRecords(result)[0])).toBeNull();
    expect(result.facts["flood.zone"]?.provenance.period).toBeNull();
  });
  it("keeps boundary zones and unknown SFHA, with each zone's own matched date", async () => {
    const zoneResponse = { features: [...zones.response.features, { attributes: { ...zones.response.features[0].attributes, DFIRM_ID: "42045C", FLD_ZONE: "AE", SFHA_TF: "T" } }, { attributes: { ...zones.response.features[0].attributes, FLD_ZONE: "A", SFHA_TF: "?" } }] };
    const result = await loadFlood(context, deps(zoneResponse));
    const records = floodRecords(result);
    expect(records).toHaveLength(3);
    expect(records.find(r => r.zone === "AE")).toMatchObject({ sfha: true, panels: [{ effectiveDate: "2009-11-18" }] });
    expect(records.find(r => r.zone === "A")?.sfha).toBeNull();
    expect(result.facts["flood.zone"]?.provenance.period).toBeNull();
  });
  it("empty zones stay missing rather than Zone X", async () => {
    expect(await loadFlood(context, deps({ features: [] }))).toMatchObject({ status: "missing", reason: "no_match", facts: {} });
  });
  it.each([{ features: [], exceededTransferLimit: true }, { error: { code: 400 } }, { features: [{ attributes: { FLD_ZONE: 5 } }] }])("rejects invalid zone responses", async raw => {
    await expect(loadFlood(context, deps(raw))).rejects.toMatchObject({ reason: "bad_response" });
  });
});

describe("docs/specs/property-facts.md — NRI building-loss-only projection", () => {
  it.each([0, 0.0000001, 0.00042639338781984775, 1])("retains dimensionless ALR_VALB %s", async value => {
    const response = { features: [{ attributes: { ...nri.response.features[0].attributes, ALR_VALB: value } }] };
    const result = await loadNri(context, deps(undefined, undefined, response));
    expect(result.facts["nri.buildingLossRate"]).toMatchObject({ value, provenance: { period: { value: "December 2025", precision: "release" }, area: { kind: "tract", id: "42101000500" }, modeled: true, retrievedAt: "2026-11-12T12:00:00.000Z" } });
  });
  it.each(["", " ", -1, -9999, 2, "0.5"])("rejects blank/sentinel/non-rate %s", async value => {
    await expect(loadNri(context, deps(undefined, undefined, { features: [{ attributes: { ...nri.response.features[0].attributes, ALR_VALB: value } }] }))).rejects.toMatchObject({ reason: "bad_response" });
  });
  it.each(["ALR_VRA_VALB", "ALR.VRA.VALT", "CF_VRA_VALB", "SOVI_SCORE", "RESL_VALUE", "RISK_SCORE", "RISK_RATNG", "RISK_VALUE", "EAL_VALPE", "EAL_VALT", "EAL_VALB", "ALR_VALP", "ALR_VALT", "POPULATION", "futureField"])("discards %s even when supplied by the source", async field => {
    const result = await loadNri(context, deps(undefined, undefined, { features: [{ attributes: { ...nri.response.features[0].attributes, [field]: "hostile-extra" } }] }));
    expect(result.status).toBe("ready");
    expect(hasForbiddenKeys(result.facts)).toBe(false);
    expect(JSON.stringify(result)).not.toContain(field);
  });
  it("never substitutes a neighboring tract, picks a duplicate, or substitutes EAL/VRA for absent ALR_VALB", async () => {
    expect(await loadNri(context, deps(undefined, undefined, { features: [{ attributes: { ...nri.response.features[0].attributes, TRACTFIPS: "42101000600" } }] }))).toMatchObject({ reason: "no_match", facts: {} });
    expect(await loadNri(context, deps(undefined, undefined, { features: [...nri.response.features, ...nri.response.features] }))).toMatchObject({ reason: "ambiguous", facts: {} });
    await expect(loadNri(context, deps(undefined, undefined, { features: [{ attributes: { TRACTFIPS: "42101000500", NRI_VER: "December 2025", EAL_VALB: 1000, ALR_VRA_VALB: 0.2 } }] }))).rejects.toMatchObject({ reason: "bad_response" });
  });
});

describe("docs/specs/property-facts.md — county radon geography gaps", () => {
  it.each(["09110", "09120", "09130", "09140", "09150", "09160", "09170", "09180", "09190", "02063", "02066"])("leaves %s unknown without assigning a historical predecessor's zone", async countyFips => {
    const result = await loadRadon({ ...context, point: null, countyFips }, deps());
    expect(result).toMatchObject({ status: "missing", reason: "no_match", facts: {} });
  });
  it("county data works without a point and keeps model year separate from artifact/retrieval", async () => {
    const result = await loadRadon({ ...context, point: null }, deps());
    expect(result.facts["radon.zone"]).toMatchObject({ value: 3, provenance: { area: { kind: "county", id: "42101", name: "Philadelphia County" }, period: { value: "1993", precision: "year" }, retrievedAt: "2026-11-12T12:00:00.000Z" } });
  });
  it("missing or malformed datasets fail independently", async () => {
    expect(await loadRadon(context, { ...deps(), datasets: async () => null })).toMatchObject({ reason: "no_dataset", facts: {} });
    await expect(loadRadon(context, { ...deps(), datasets: async () => ({ schemaVersion: 1, rows: [{ countyFips: "42101", zone: 0 }] }) })).rejects.toThrow();
  });
});

describe("docs/specs/property-facts.md — partial flood failure metadata", () => {
  it("marks malformed panel identity as a source failure while retaining the zone", async () => {
    const result = await loadFlood(context, deps(undefined, { features: [...panels.response.features, { attributes: { FIRM_PAN: "4207570184G", EFF_DATE: 1168992000000 } }] }));
    expect(result).toMatchObject({ status: "partial", reason: "bad_response" });
    expect(floodPeriod(floodRecords(result)[0])).toBeNull();
  });
  it("carries the bounded transport's 429 deadline back to the engine", async () => {
    const { SourceFailure } = await import("../../lib/property-facts/transport");
    const transport = deps();
    const result = await loadFlood(context, { ...transport, fetchImpl: async (input, init) => {
      if (String(input).startsWith(`${firmLayer}/query?`)) throw new SourceFailure("rate_limit", NOW + 3600000);
      return transport.fetchImpl(input, init);
    } });
    expect(result).toMatchObject({ status: "partial", reason: "rate_limit", retryAfter: "2026-11-12T13:00:00.000Z" });
    expect(floodRecords(result)[0].zone).toBe("X");
  });
});
