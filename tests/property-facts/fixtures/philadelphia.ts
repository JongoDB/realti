// Selected public property facts recorded 2026-11-12 from https://phl.carto.com/api/v2/sql.
// OPA: location='1400 JOHN F KENNEDY BLVD'; L&I: opa_account_num='782273400'.
// Current permits/violations ordered by event date DESC NULLS LAST, record number ASC.
// Trimmed to one record per table; only requested fields. No people, narratives or geometry.
// City of Philadelphia owns its database; these bare facts are shared under its free
// use/display terms (not CC0), as-is, with no accuracy warranty and hold-harmless conditions:
// https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/
// https://opendataphilly.org/datasets/licenses-and-inspections-building-and-zoning-permits/
// https://opendataphilly.org/datasets/licenses-and-inspections-code-violations/
export const recordedOpa = { rows: [{ parcel_number: "782273400", location: "1400 JOHN F KENNEDY BLVD", unit: null, zip_code: "19107", assessment_date: "2026-04-29T15:47:59Z", market_value: 136808700, market_value_date: null, taxable_land: 0, taxable_building: 0, total_area: 330443, total_livable_area: 891135, year_built: "2015" }] };
export const recordedPermits = { rows: [{ permitnumber: "MP-2026-005835", permittype: "Mechanical", permitissuedate: "2026-11-05T05:00:00Z", status: "Issued", permitcompleteddate: null }] };
export const recordedViolations = { rows: [{ casenumber: "CF-2021-034284", violationnumber: "VI-2021-025996", violationcode: "FC-13-1006.1", violationcodetitle: "MEANS OF EGRESS ILLUMINATION", violationdate: "2021-04-27T04:00:00Z", violationstatus: "OPEN", violationresolutiondate: null, casecreateddate: "2021-04-30T13:33:10Z", casestatus: "IN VIOLATION" }] };
// Synthetic variations for leading zeros, missing values, bounds and hostile additions.
export const opa = { rows: [{ ...recordedOpa.rows[0], parcel_number: "001234567", market_value: 100000, total_area: 1000, total_livable_area: 2000 }] };
export const permits = { rows: [{ ...recordedPermits.rows[0], permitnumber: "P1", permitissuedate: "2026-01-02T00:00:00Z", status: "COMPLETED" }] };
export const violations = { rows: [{ ...recordedViolations.rows[0], casenumber: "C1", violationnumber: "V1", violationcode: "PM-1", violationcodetitle: "EXTERIOR STRUCTURE", violationdate: "2026-02-03T00:00:00Z", casecreateddate: "2026-01-01T00:00:00Z", casestatus: "OPEN" }] };
export function philadelphiaFetch(opaResponse: unknown = opa, permitResponse: unknown = permits, violationResponse: unknown = violations): typeof fetch {
  return async input => {
    const url = new URL(String(input));
    if (`${url.origin}${url.pathname}` !== "https://phl.carto.com/api/v2/sql") throw new Error("unknown_philadelphia_fixture");
    const q = url.searchParams.get("q") ?? "";
    if (q.includes("FROM opa_properties_public ")) return Response.json(opaResponse);
    if (q.includes("FROM permits ")) return Response.json(permitResponse);
    if (q.includes("FROM violations ")) return Response.json(violationResponse);
    throw new Error("unknown_philadelphia_fixture");
  };
}
