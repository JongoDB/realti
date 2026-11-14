import { describe, expect, it } from "vitest";
import { propertyFactsEngineCopy as copy } from "../../lib/copy/property-facts";
import { wildfireDataSchema, wildfireDatasetVersion } from "../../lib/property-facts/wildfire-data";
import { loadWildfire } from "../../lib/property-facts/adapters/wildfire";
import { hasForbiddenKeys } from "../../lib/property-facts/model";
import { propertyFactsDataset } from "../../lib/property-facts/datasets";
import { nationalSources } from "../../lib/property-facts/sources";
import type { PropertyFactsContext, SourceDependencies } from "../../lib/property-facts/model";
import { prepareWildfire } from "../../scripts/property-facts/prepare-wildfire";
import input from "./fixtures/wildfire-input.json";

const context: PropertyFactsContext = { situs: null, addressKey: "private", censusAddressKey: "private", state: "DC", stateFips: "11", point: null, countyFips: "11001", countyName: "District of Columbia", tractGeoid: null, placeGeoid: null, subdivisionGeoid: null, resolvedAt: null, benchmark: null, vintage: null, censusPending: false };

describe("docs/specs/property-facts.md — USFS wildfire", () => {
  it("USFS burn probability distinguishes DC blank from true zero (synthetic zero row)", async () => {
    const source = nationalSources.find(source => source.id === "usfs.wildfire")!;
    const deps: SourceDependencies = { cachedFacts: async () => null, now: () => Date.parse("2026-11-12T12:00:00Z"), deadline: Infinity,
      fetchImpl: async () => { throw new Error("offline_source_must_not_fetch"); },
      datasets: async () => prepareWildfire(Buffer.from(input.csv, "latin1"), Buffer.from(input.fieldsCsv), "2026-11-12T12:00:00.000Z"),
    };
    const blank = await source.load(context, deps);
    expect(blank).toMatchObject({ status: "missing", reason: "no_match", facts: {} });
    expect(blank.facts["wildfire.burnProbability"]?.value ?? null).toBeNull();
    const zero = await source.load({ ...context, countyFips: "01001" }, deps);
    expect(zero.facts["wildfire.burnProbability"]?.value).toBe(0);
  });
});

const now = Date.parse("2026-11-12T12:00:00Z");
function deps(dataset: unknown): SourceDependencies {
  return { cachedFacts: async () => null, now: () => now, deadline: now + 3000, datasets: async id => {
    if (id !== "usfs.wildfire") throw new Error("unknown_fixture_dataset");
    return dataset;
  }, fetchImpl: async () => { throw new Error("offline_source_must_not_fetch"); } };
}

describe("docs/specs/property-facts.md — wildfire provenance and gaps", () => {
  it("tiny positive probabilities never display as zero", () => {
    expect(copy.wildfire(0)).toBe("Modeled annual burn probability: 0% in this county");
    expect(copy.wildfire(0.000000627)).toBe("Modeled annual burn probability: 0.0000627% in this county");
    expect(copy.wildfire(0.000076708)).toBe("Modeled annual burn probability: 0.00767% in this county");
    expect(copy.wildfire(0.000000000001)).toBe("Modeled annual burn probability: 0.0000000001% in this county");
  });
  it("uses the county without a point, separates release from landscape and source verification", async () => {
    const fixture = prepareWildfire(Buffer.from(input.csv, "latin1"), Buffer.from(input.fieldsCsv), "2026-11-12T12:00:00.000Z");
    const result = await loadWildfire({ ...context, countyFips: "42101", countyName: "Philadelphia County" }, deps(fixture));
    expect(result.facts["wildfire.burnProbability"]).toMatchObject({ value: 0.000076708, provenance: {
      publisher: "US Forest Service", sourceUrl: "https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030", sourceRecordId: "42101",
      area: { kind: "county", id: "42101", name: "Philadelphia County" }, period: { value: "2020–2022", precision: "release" },
      modeled: true, retrievedAt: "2026-11-12T12:00:00.000Z",
    } });
    expect(hasForbiddenKeys(result.facts)).toBe(false);
    expect(wildfireDatasetVersion(fixture.manifest)).not.toBe(wildfireDatasetVersion({ ...fixture.manifest, verifiedAt: "2026-11-13T12:00:00.000Z" }));
  });
  it.each([null, undefined])("missing dataset %s stays a local gap", async dataset => {
    expect(await loadWildfire(context, deps(dataset))).toMatchObject({ status: "missing", reason: "no_dataset", facts: {} });
  });
  it("missing county context does not read a dataset", async () => {
    const never = { ...deps(null), datasets: async () => { throw new Error("must_not_read"); } };
    expect(await loadWildfire({ ...context, countyFips: null }, never)).toMatchObject({ status: "missing", reason: "no_context", facts: {} });
  });
  it("never guesses a nearby county or accepts corrupted prepared data", async () => {
    const fixture = prepareWildfire(Buffer.from(input.csv, "latin1"), Buffer.from(input.fieldsCsv), "2026-11-12T12:00:00.000Z");
    expect(await loadWildfire({ ...context, countyFips: "99999" }, deps(fixture))).toMatchObject({ status: "missing", reason: "no_match", facts: {} });
    fixture.rows[0].meanAnnualBurnProbability = 0.1;
    await expect(loadWildfire(context, deps(fixture))).rejects.toThrow();
  });
  it.each(["01001", "24031", "37119", "48201", "06037", "02063", "15003"])("bundled national data covers %s without a state registration or point", async countyFips => {
    const dataset = wildfireDataSchema.parse(await propertyFactsDataset("usfs.wildfire"));
    expect((await loadWildfire({ ...context, countyFips }, deps(dataset))).status).toBe("ready");
  });
});
