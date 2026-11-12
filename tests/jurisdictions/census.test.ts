import { afterEach, describe, expect, it, vi } from "vitest";
import { layers, lookupAddress } from "../../lib/jurisdictions/census";
import { addressKey, normalizedAddress } from "../../lib/jurisdictions/model";
import { fixtureFetch, geographyFixture, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — Census request and parser", () => {
  afterEach(() => vi.useRealTimers());
  it("requests only structured normalized components and all named layers without caching", async () => {
    const fetchImpl = vi.fn(fixtureFetch());
    const result = await lookupAddress({ ...publicAddress, addressLine: "  1400  John F Kennedy Blvd Apt 2  ", state: "pa", zip: "19107-1234" }, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    const request = new URL(String(url));
    expect(request.origin + request.pathname).toBe("https://geocoding.geo.census.gov/geocoder/geographies/address");
    expect(Object.fromEntries(request.searchParams)).toEqual({ street: "1400 John F Kennedy Blvd Apt 2", city: "Philadelphia", state: "PA", zip: "19107-1234", benchmark: "Public_AR_Current", vintage: "Current_Current", format: "json", layers: layers.join(",") });
    expect(init).toMatchObject({ method: "GET", redirect: "manual", cache: "no-store" });
    expect(result.facts).toMatchObject({ stateFips: "42", countyFips: "42101", countySubdivisionGeoid: "4210160000", placeGeoid: "4260000", unifiedSchoolDistrictGeoid: "4218990", censusTractGeoid: "42101000500" });
    expect(result.lookup).toMatchObject({ returnedBenchmark: { name: "Public_AR_Current", id: "4" }, returnedVintage: { name: "Current_Current", id: "4" } });
    expect(JSON.stringify(result)).not.toMatch(/POP|coordinates|secret/);
    expect(addressKey({ ...publicAddress, state: " pa ", city: " Philadelphia  " })).toBe(addressKey(publicAddress));
    expect(normalizedAddress({ addressLine: " A   Unit #2 ", city: null, state: null, zip: null }).addressLine).toBe("A Unit #2");
  });
  it.each(["pa", "md", "nc", "split", "cdp", "rural"] as const)("accepts national fixture variation: %s", async kind => {
    const result = await lookupAddress(publicAddress, { fetchImpl: fixtureFetch(kind) });
    expect(result.lookup.status).toBe("resolved");
    expect(result.lookup.placeStatus).toBe(kind === "split" || kind === "rural" ? "not_in_place" : "present");
    if (kind === "cdp") expect(result.facts.placeKind).toBe("census_designated");
    if (kind === "split") expect(result.facts.elementarySchoolDistrictGeoid).toBe("0406300");
  });
  it("retains valid facts and incomplete split coverage without inventing Unified; Unified satisfies coverage", async () => {
    const body = geographyFixture("split");
    const geo = body.result.addressMatches[0].geographies;
    delete geo["Secondary School Districts"];
    const partial = await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
    expect(partial.lookup.status).toBe("partial");
    expect(partial.facts).toMatchObject({ elementarySchoolDistrictGeoid: "0406300", secondarySchoolDistrictGeoid: null, countyFips: "04013" });
    geo["Unified School Districts"] = [{ GEOID: "0400001", NAME: "Unified" }];
    expect((await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) })).lookup.status).toBe("resolved");
  });
  it.each([undefined, [], [{ GEOID: "42101", NAME: "One" }, { GEOID: "42102", NAME: "Two" }], [{ GEOID: "24101", NAME: "Wrong state" }], [{ GEOID: "4210x", NAME: "Non-digit" }], [{ GEOID: "42101" }]])("nulls missing, malformed, ambiguous or incompatible counties", async layer => {
    const body = geographyFixture();
    body.result.addressMatches[0].geographies.Counties = layer;
    const result = await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
    expect(result.facts.countyFips).toBeNull();
    expect(result.lookup.status).toBe("partial");
    expect(result.facts.unifiedSchoolDistrictGeoid).toBe("4218990");
  });
  it("rejects mismatched county prefixes while preserving other layers", async () => {
    const body = geographyFixture();
    const geo = body.result.addressMatches[0].geographies;
    geo["County Subdivisions"] = [{ GEOID: "4200160000", NAME: "Wrong county" }];
    geo["Census Tracts"] = [{ GEOID: "42001000500", NAME: "Wrong county" }];
    const result = await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
    expect(result.facts).toMatchObject({ countySubdivisionGeoid: null, censusTractGeoid: null, countyFips: "42101" });
  });
  it("distinguishes invalid place data from confirmed non-place and prefers valid incorporated place", async () => {
    const body = geographyFixture();
    const geo = body.result.addressMatches[0].geographies;
    geo["Census Designated Places"] = [{ GEOID: "4200001", NAME: "CDP" }];
    const lookup = () => lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
    expect((await lookup()).facts.placeKind).toBe("incorporated");
    geo["Incorporated Places"] = [{ GEOID: "bad", NAME: "Invalid" }];
    delete geo["Census Designated Places"];
    expect((await lookup()).lookup).toMatchObject({ status: "resolved", placeStatus: "unavailable" });
    geo["Incorporated Places"] = null;
    expect((await lookup()).lookup.placeStatus).toBe("unavailable");
  });
  it.each([0, 2])("requires exactly one address match (%i)", async count => {
    const body = geographyFixture();
    body.result.addressMatches = Array.from({ length: count }, () => body.result.addressMatches[0]);
    const fetchImpl = vi.fn(async () => Response.json(body));
    const result = await lookupAddress(publicAddress, { fetchImpl, now: () => 0 });
    expect(result.lookup.status).toBe(count ? "ambiguous" : "no_match");
    expect(result.lookup.retryAfter).toBe("1970-01-02T00:00:00.000Z");
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(Object.values(result.facts).every(value => value === null)).toBe(true);
  });
  it("records insufficient addresses without any HTTP; street+ZIP and street+city/state suffice", async () => {
    const fetchImpl = vi.fn(fixtureFetch());
    expect((await lookupAddress({ ...publicAddress, addressLine: null }, { fetchImpl })).lookup.status).toBe("insufficient_address");
    expect(fetchImpl).not.toHaveBeenCalled();
    await lookupAddress({ ...publicAddress, city: null, state: null }, { fetchImpl });
    await lookupAddress({ ...publicAddress, zip: null }, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it.each([400, 401, 404, 429, 500])("does not retry HTTP %i inline", async status => {
    const fetchImpl = vi.fn(async () => new Response("", { status }));
    const result = await lookupAddress(publicAddress, { fetchImpl, now: () => 0 });
    expect(result.lookup).toMatchObject({ status: "unavailable", errorCode: `http_${status}`, retryAfter: status === 429 ? "1970-01-01T00:15:00.000Z" : "1970-01-02T00:00:00.000Z" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it.each(["3600", "Thu, 01 Jan 1970 02:00:00 GMT", "garbage", "0", "99999999999999999999999999"])("persists a bounded valid 429 cooldown: %s", async header => {
    const result = await lookupAddress(publicAddress, { fetchImpl: async () => new Response("", { status: 429, headers: { "Retry-After": header } }), now: () => 0 });
    const expected = header === "3600" ? 3600000 : header.includes("GMT") ? 7200000 : 900000;
    expect(Date.parse(result.lookup.retryAfter!)).toBe(expected);
  });
  it.each([502, 503, 504, "transport"])("retries once with jitter on %s", async status => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(async () => { if (status === "transport") throw new Error("private address"); return new Response("", { status: Number(status) }); }).mockImplementation(fixtureFetch());
    const result = await lookupAddress(publicAddress, { fetchImpl, sleep, random: () => 0 });
    expect(result.lookup.status).toBe("resolved");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(250);
  });
  it.each(["json", "schema", "content_type", "redirect", "body_size"])("does not retry invalid %s responses", async kind => {
    const fetchImpl = vi.fn(async () => kind === "json" ? new Response("{", { headers: { "content-type": "application/json" } }) : kind === "schema" ? Response.json({}) : kind === "redirect" ? new Response("", { status: 302 }) : kind === "body_size" ? new Response('"' + "x".repeat(1048576) + '"', { headers: { "content-type": "application/json" } }) : new Response("text"));
    const result = await lookupAddress(publicAddress, { fetchImpl });
    expect(result.lookup).toMatchObject({ status: "unavailable", errorCode: kind });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it.each(["headers", "body"])("bounds stalled %s through retries and the total budget", async stage => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>(async () => stage === "headers" ? new Promise(() => {}) : new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    const start = Date.now();
    const result = lookupAddress(publicAddress, { fetchImpl, random: () => 0 });
    await vi.advanceTimersByTimeAsync(6000);
    expect((await result).lookup).toMatchObject({ status: "unavailable", errorCode: "timeout" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(Date.now() - start).toBeLessThanOrEqual(6000);
  });
});

it("rejects unsupported state identifiers with missing STUSAB instead of treating undefined as a match", async () => {
  const body = geographyFixture();
  body.result.addressMatches[0].geographies.States = [{ GEOID: "99" }];
  const result = await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
  expect(result.facts.stateFips).toBeNull();
  expect(result.facts.jurisdictionState).toBeNull();
  expect(result.lookup.status).toBe("partial");
});

it("stores only finite matched coordinates in latitude/longitude order and rejects an invalid pair", async () => {
  const body = geographyFixture();
  body.result.addressMatches[0].coordinates = { x: -75.1636, y: 39.9526 };
  const read = () => lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
  expect((await read()).facts).toMatchObject({ geocodeLatitude: 39.9526, geocodeLongitude: -75.1636 });
  body.result.addressMatches[0].coordinates = { x: -75.1636, y: 91 };
  expect((await read()).facts).toMatchObject({ geocodeLatitude: null, geocodeLongitude: null });
});

describe("docs/specs/deal-model.md — bounded shared cooldown", () => {
  it.each(["9999999999", "Thu, 01 Jan 2300 00:00:00 GMT"])("caps a parseable Retry-After at 24 hours: %s", async header => {
    const result = await lookupAddress(publicAddress, { fetchImpl: async () => new Response("", { status: 429, headers: { "Retry-After": header } }), now: () => 0 });
    expect(result.lookup.retryAfter).toBe("1970-01-02T00:00:00.000Z");
  });
});
