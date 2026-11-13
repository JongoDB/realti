import { describe, expect, it, vi } from "vitest";
import { factsSchema, type PropertyFactsContext, type SourceDependencies } from "../../lib/property-facts/model";
import { registeredSources } from "../../lib/property-facts/sources";
import { eventDate, matchOpa } from "../../lib/property-facts/adapters/pa/philadelphia";
import { opa, permits, violations, philadelphiaFetch } from "./fixtures/philadelphia";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const context: PropertyFactsContext = { situs: { line: "1400 John F Kennedy Blvd", zip5: "19107" }, addressKey: "hash", censusAddressKey: "hash", state: "PA", stateFips: "42", point: null, countyFips: "42101", countyName: null, tractGeoid: null, placeGeoid: null, subdivisionGeoid: null, resolvedAt: null, benchmark: null, vintage: null, censusPending: false };
const deps = (fetchImpl = philadelphiaFetch()): SourceDependencies => ({ fetchImpl, now: () => NOW, deadline: NOW + 3000, datasets: async () => null, cachedFacts: async () => null });
const source = (id: string) => registeredSources().find(s => s.id === id)!;
describe("docs/specs/property-facts.md — RLT-52 exact Philadelphia contracts", () => {
  it("splits only the trailing unit when the street itself contains UNIT", async () => {
    const fetchImpl = vi.fn(philadelphiaFetch({ rows: [{ ...opa.rows[0], location: "1 UNIT ST", unit: "2" }] }));
    expect(await matchOpa({ ...context, situs: { line: "1 UNIT ST APT 2", zip5: "19107" } }, deps(fetchImpl))).toMatchObject({ account: "001234567" });
    const sql = new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("q");
    expect(sql).toContain("location='1 UNIT ST'"); expect(sql).toContain("COALESCE(unit,'')='2'");
  });
  it("rejects a backslash situs locally without a request", async () => {
    const fetchImpl = vi.fn(philadelphiaFetch());
    expect(await matchOpa({ ...context, situs: { line: "1\\ MAIN ST", zip5: "19107" } }, deps(fetchImpl))).toEqual({ reason: "no_context" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("keeps percent signs literal in the exact street and unit predicates", async () => {
    const fetchImpl = vi.fn(philadelphiaFetch({ rows: [{ ...opa.rows[0], location: "1% MAIN ST", unit: "%" }] }));
    expect(await matchOpa({ ...context, situs: { line: "1% MAIN ST APT %", zip5: "19107" } }, deps(fetchImpl))).toMatchObject({ account: "001234567" });
    const sql = new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("q");
    expect(sql).toContain("location='1% MAIN ST'"); expect(sql).toContain("COALESCE(unit,'')='%'"); expect(sql).not.toMatch(/\bLIKE\b/);
  });
  it.each([
    ["2021-04-30T02:15:00Z", "2021-04-29"],
    ["2026-11-05T05:00:00Z", "2026-11-05"],
    ["2021-04-30", "2021-04-30"],
  ])("uses the City's calendar date for %s", (instant, expected) => {
    expect(eventDate(instant)).toBe(expected);
  });
  it.each([null, 0, "0", "0000"])("treats the City's unknown year_built sentinel %s as ready with no year", async year_built => {
    const result = await source("pa.opa").load(context, deps(philadelphiaFetch({ rows: [{ ...opa.rows[0], year_built }] })));
    expect(result).toMatchObject({ status: "ready", facts: { "pa.opa": { value: { yearBuilt: null } } } });
    expect(result.reason).toBeUndefined();
  });
  it.each([null, "1910", "19107' OR true"])("does not query OPA without validated ZIP5 (%s)", async zip5 => {
    const fetchImpl = vi.fn(philadelphiaFetch());
    expect(await matchOpa({ ...context, situs: { line: "1400 JOHN F KENNEDY BLVD", zip5 } }, deps(fetchImpl))).toEqual({ reason: "no_context" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each(["  1400  john f kennedy blvd apt 02 ", "1400 JOHN F KENNEDY BLVD UNIT 02", "1400 JOHN F KENNEDY BLVD #02"])("normalizes only whitespace/case and explicitly matches trailing unit: %s", async line => {
    const fetchImpl = vi.fn(philadelphiaFetch({ rows: [{ ...opa.rows[0], unit: "02" }] }));
    expect(await matchOpa({ ...context, situs: { line, zip5: "19107" } }, deps(fetchImpl))).toMatchObject({ account: "001234567" });
    expect(new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("q")).toBe("SELECT parcel_number,location,unit,zip_code,assessment_date,market_value,market_value_date,taxable_land,taxable_building,total_area,total_livable_area,year_built FROM opa_properties_public WHERE location='1400 JOHN F KENNEDY BLVD' AND zip_code='19107' AND COALESCE(unit,'')='02' LIMIT 2");
  });
  it("SQL-escapes apostrophes in both street and unit within the fixed template", async () => {
    const fetchImpl = vi.fn(philadelphiaFetch({ rows: [] }));
    await matchOpa({ ...context, situs: { line: "1 O'BRIEN ST APT A'1", zip5: "19107" } }, deps(fetchImpl));
    const sql = new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("q");
    expect(sql).toContain("location='1 O''BRIEN ST'"); expect(sql).toContain("COALESCE(unit,'')='A''1'");
  });
  it.each([{ location: "1400 JFK BLVD" }, { unit: "2" }, { zip_code: "19102" }])("rejects a returned situs mismatch %j without substitutions", async change => {
    const result = await matchOpa(context, deps(philadelphiaFetch({ rows: [{ ...opa.rows[0], ...change }] })));
    expect(result).toEqual({ reason: "no_match" });
  });
  it.each(["", "123x", "123456789012345678901", 123])("rejects malformed account %s", async account => {
    await expect(matchOpa(context, deps(philadelphiaFetch({ rows: [{ ...opa.rows[0], parcel_number: account }] })))).rejects.toThrow();
  });
  it.each(["pa.permits", "pa.violations"])("%s falls back to exactly one shared OPA query when there is no cache", async id => {
    const fetchImpl = vi.fn(philadelphiaFetch());
    const result = await source(id).load(context, deps(fetchImpl));
    expect(result.status).toBe("ready"); expect(fetchImpl).toHaveBeenCalledTimes(2);
    const queries = fetchImpl.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("q")!);
    expect(queries[0]).toContain("FROM opa_properties_public "); expect(queries[1]).toContain("opa_account_num='001234567'");
    expect(factsSchema.safeParse(result.facts).success).toBe(true);
  });
  it("unknown OPA dates stay unknown and malformed numeric fields retain the remaining facts", async () => {
    const result = await source("pa.opa").load(context, deps(philadelphiaFetch({ rows: [{ ...opa.rows[0], market_value: -1, total_area: "", assessment_date: null, year_built: null }] })));
    expect(result).toMatchObject({ status: "partial", reason: "bad_response", facts: { "pa.opa": { value: { marketValueCents: null, parcelSqft: null, buildingSqft: 2000, taxableLandCents: 0, assessmentDate: null, yearBuilt: null } } } });
  });
  it.each(["pa.permits", "pa.violations"])("%s rejects error envelopes, missing rows, excess rows and invalid current fields", async id => {
    const row = id === "pa.permits" ? permits.rows[0] : violations.rows[0];
    const invalid = id === "pa.permits" ? { ...row, permitissuedate: "2026-02-30" } : { ...row, violationcodetitle: undefined };
    for (const body of [{ error: ["private SQL"] }, {}, { rows: null }, { rows: Array(22).fill(row) }, { rows: [row], total_rows: 2 }, { rows: [invalid] }]) {
      const fetchImpl = philadelphiaFetch(opa, body, body);
      await expect(source(id).load(context, deps(fetchImpl))).rejects.toThrow();
    }
  });
  it("keeps null event dates unknown, including null permit issue and violation dates", async () => {
    const p = await source("pa.permits").load(context, deps(philadelphiaFetch(opa, { rows: [{ ...permits.rows[0], permitissuedate: null }] })));
    const v = await source("pa.violations").load(context, deps(philadelphiaFetch(opa, permits, { rows: [{ ...violations.rows[0], violationdate: null }] })));
    expect(p.facts["pa.permits"]?.value?.records[0].issuedDate).toBeNull();
    expect(v.facts["pa.violations"]?.value?.records[0].date).toBeNull();
  });
});
