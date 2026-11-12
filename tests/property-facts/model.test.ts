import { describe, expect, it } from "vitest";
import { factsSchema, registrationSchema, hasForbiddenKeys } from "../../lib/property-facts/model";

const provenance = { publisher: "FEMA", sourceUrl: "https://www.fema.gov/", sourceRecordId: "42101000500", area: { kind: "tract", id: "42101000500", name: null }, period: { value: "2025-12", precision: "month" }, datasetVersion: "2025", modeled: true, retrievedAt: "2026-11-12T12:00:00.000Z" };
describe("docs/specs/property-facts.md — positive schemas and privacy", () => {
  it("retains known zero, unknown null and independent original provenance", () => {
    const facts = factsSchema.parse({ "nri.buildingLossRate": { key: "nri.buildingLossRate", value: 0, provenance }, "wildfire.burnProbability": { key: "wildfire.burnProbability", value: null, provenance } });
    expect(facts["nri.buildingLossRate"]?.value).toBe(0);
    expect(facts["wildfire.burnProbability"]?.value).toBeNull();
    expect(facts["nri.buildingLossRate"]?.provenance.period?.value).toBe("2025-12");
    expect(factsSchema.safeParse({ ...facts, futureField: true }).success).toBe(false);
    expect(factsSchema.safeParse({ "nri.buildingLossRate": { key: "nri.buildingLossRate", value: -1, provenance } }).success).toBe(false);
  });
  it.each(["POPULATION", "Population_Served_Count", "owner_1", "owner_2", "ownername", "mailing_care_of", "fema_nri_risk_rating", "ALR_VRA_VALB", "ALR-VRA-VALT", "riskScore", "EAL_VALB", "previous_owner", "greatSchools", "SOVI_SCORE", "RESL_VALUE", "contractorName"])("rejects recursive alias %s", key => {
    expect(hasForbiddenKeys({ allowed: [{ [key]: "secret" }] })).toBe(true);
    expect(factsSchema.safeParse({ "nri.buildingLossRate": { key: "nri.buildingLossRate", value: 0, provenance: { ...provenance, [key]: "secret" } } }).success).toBe(false);
  });
  it("allows publisher organizations, districts and no people metrics", () => {
    expect(hasForbiddenKeys({ publisher: "EPA", providerName: "Provider", schoolDistrict: "District" })).toBe(false);
  });
  it("validates optional registrations with enumerated matching IDs, conjunctive padded coverage and unique sources", () => {
    const source = { id: "pa.mine", adapterId: "pa.mine", factKeys: ["pa.mine"], coverage: { state: "PA", countyFips: ["42101"], placeGeoids: ["4260000"] }, sourceUrl: "https://gis.dep.pa.gov/msiRisk/", verifiedAt: "2026-11-12", program: { coverageCents: 15000000, annualPremiumCents: 4125, rateSourceUrl: "https://www.pa.gov/", verifiedAt: "2026-11-12" } };
    const registration = { schemaVersion: 1, state: "PA", sources: [source] };
    expect(registrationSchema.safeParse(registration).success).toBe(true);
    for (const bad of [{ ...registration, unknown: 1 }, { ...registration, sources: [source, source] }, { ...registration, sources: [{ ...source, adapterId: "arbitrary" }] }, { ...registration, sources: [{ ...source, factKeys: ["pa.opa"] }] }, { ...registration, sources: [{ ...source, coverage: { state: "PA", countyFips: ["24001"] } }] }, { ...registration, sources: [{ ...source, coverage: { state: "PA", countyFips: ["101"] } }] }, { ...registration, sources: [{ ...source, id: "pa.opa", adapterId: "pa.opa", factKeys: ["pa.opa"] }] }]) expect(registrationSchema.safeParse(bad).success).toBe(false);
  });
});

import { areaPayloadSchema, areaManifestSchema, areaDataSchema } from "../../lib/property-facts/model";
const fixed = { fixed: [{ providerId: "12345", brandName: "Example internet", technology: 50, speedPairsMbps: [{ download: 100, upload: 20 }, { download: 50, upload: 50 }] }] };
const mobile = { mobile: [{ providerId: "12345", providerName: "Example provider", brandName: "Example mobile", technology: 500, speedTier: "7/1", minDownloadMbps: 7, minUploadMbps: 1, environment: 0 }] };
const manifest = { schemaVersion: 1, sourceId: "fcc.fixed.hex8", areaKey: "882a1340a9fffff", resolution: 8, filingDate: "2026-06-30", revision: "2026-09-01", datasetVersion: "2026-06-30-r1", sourceUrl: "https://broadbandmap.fcc.gov/", retrievedAt: "2026-11-12T12:00:00.000Z", complete: true, files: [{ fileId: "12345", fileName: "fixed-PA.csv", fileType: "csv", stateFips: "42", providerId: null, providerName: null, technology: null, speedTier: null }] };
describe("property-facts.md: panel exposes parcel facts and no people data — area datasets", () => {
  it("accepts only bounded fixed speed pairs and distinct provider mobile tier/environment offers", () => {
    expect(areaPayloadSchema.safeParse(fixed).success).toBe(true);
    expect(areaPayloadSchema.safeParse(mobile).success).toBe(true);
    expect(areaManifestSchema.safeParse(manifest).success).toBe(true);
    expect(areaDataSchema.safeParse({ payload: fixed, manifest }).success).toBe(true);
    expect(areaDataSchema.safeParse({ payload: mobile, manifest }).success).toBe(false);
    expect(areaPayloadSchema.safeParse({ mobile: [{ ...mobile.mobile[0], minDownloadMbps: 35, minUploadMbps: 3 }] }).success).toBe(false);
    expect(areaPayloadSchema.safeParse({ fixed: [{ ...fixed.fixed[0], speedPairsMbps: [{ download: 100, upload: -1 }] }] }).success).toBe(false);
    expect(areaPayloadSchema.safeParse({ ...fixed, future: true }).success).toBe(false);
    expect(areaPayloadSchema.safeParse({ mobile: [{ ...mobile.mobile[0], technology: 400, speedTier: "7/1" }] }).success).toBe(false);
  });
  it.each(["ALR_VRA_VALB", "ALR.VRA.VALT", "owner_1", "Population_Served_Count", "contractorName"])("rejects %s in both payload and manifests", key => {
    expect(areaPayloadSchema.safeParse({ fixed: [{ ...fixed.fixed[0], [key]: "secret" }] }).success).toBe(false);
    expect(areaManifestSchema.safeParse({ ...manifest, files: [{ ...manifest.files[0], [key]: "secret" }] }).success).toBe(false);
  });
});

describe("docs/specs/property-facts.md — structured flood boundary", () => {
  it("rejects the unstructured flood-zone string representation", () => {
    expect(factsSchema.safeParse({ "flood.zone": { key: "flood.zone", value: "X", provenance } }).success).toBe(false);
  });
});
