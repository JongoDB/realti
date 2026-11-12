import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propertyFactsDeps } from "../../app/s/[searchId]/homes/property-facts-transport";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { getDb } from "../../lib/db/client";
import { homes, propertyFactSources } from "../../lib/db/schema";
import { factsSchema, hasForbiddenKeys, propertyFactsDTOSchema } from "../../lib/property-facts/model";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import * as sourceCatalog from "../../lib/property-facts/sources";
import { registeredSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import { coalMatch, depService, empty, hostileMatch, miningMatch, nullIdMatch, depFetch } from "./fixtures/dep";

const NOW = Date.parse("2026-11-12T12:00:00Z");
describe("docs/specs/property-facts.md — RLT-53 PA mine subsidence and schools", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("mine-schools@example.com")).id;
    const search = await createSearch(actor, "Mine and schools");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/mine", facts: publicAddress });
    if (!home.ok) throw new Error(home.code);
    homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch(), now: () => NOW });
  });
  const source = () => registeredSources().find(source => source.id === "pa.mine")!;
  const scope = () => and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, "pa.mine"));
  const stored = async () => (await getDb().select().from(propertyFactSources).where(scope()))[0];
  async function row(now = NOW) {
    const result = await readHomeFacts(actor, searchId, homeId, { now });
    if (!result.ok) throw new Error(result.code);
    return result.value.groups.flatMap(group => group.rows).find(row => row.key === "pa.mine");
  }
  async function load(fetchImpl: typeof fetch, now = NOW) {
    await ensureHomeFacts(actor, searchId, homeId, { sources: [source()], fetchImpl, now: () => now });
  }
  it("Coal-region note and Census districts have dated official sources without ratings", async () => {
    const mine = registeredSources().filter(source => source.id === "pa.mine");
    await ensureHomeFacts(actor, searchId, homeId, { sources: mine, fetchImpl: depFetch(), now: () => NOW });
    const result = await readHomeFacts(actor, searchId, homeId, { now: NOW });
    if (!result.ok) throw new Error(result.code);
    const rows = result.value.groups.flatMap(group => group.rows);
    expect(rows.find(row => row.key === "pa.mine")).toMatchObject({
      value: "DEP maps underground mining or coal in this area. PA Mine Subsidence Insurance lists residential coverage of $150,000 for $41.25 a year. Confirm current terms and your location with DEP.",
      source: { label: "Pennsylvania DEP", url: "https://www.pa.gov/services/dep/apply-for-department-of-environmental-protection-mine-subsidence-insurance" },
      asOf: null, checkedAt: new Date(NOW).toISOString(), state: "ready",
    });
    expect(rows.find(row => row.key === "school.unified")).toMatchObject({ value: "Unified official name", asOf: "2026-11-12", checkedAt: new Date(NOW).toISOString() });
    const html = renderToStaticMarkup(createElement(PropertyFactsPanel, { value: result.value, searchId, homeId }));
    expect(html).toContain("Rate verified 2026-11-12");
    expect(html).toContain("As-of date: Not on file");
    expect(html).toContain("Checked 2026-11-12");
    expect(html).toContain("Find this district on Future Ready PA Index");
    expect(html).not.toMatch(/school.?rating|school.?rank|test.?scores|greatschools/i);
  });

  it.each([
    [miningMatch, coalMatch, true, true], [miningMatch, empty, true, false],
    [empty, coalMatch, false, true], [empty, empty, false, false], [nullIdMatch, empty, true, false],
  ])("queries both DEP layers and retains only booleans (%j, %j)", async (mining, coal, mappedUndergroundMining, coalPossiblyMined) => {
    const fetchImpl = vi.fn(depFetch(mining, coal));
    await load(fetchImpl);
    expect(factsSchema.parse((await stored()).facts)["pa.mine"]?.value).toEqual({ mappedUndergroundMining, coalPossiblyMined });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [index, [input, init]] of fetchImpl.mock.calls.entries()) {
      const url = new URL(String(input));
      expect(`${url.origin}${url.pathname}`).toBe(`${depService}/${index}/query`);
      expect(Object.fromEntries(url.searchParams)).toEqual({ f: "json", where: "1=1", geometry: "0,0", geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "OBJECTID,ID", returnGeometry: "false", resultRecordCount: "100" });
      expect(init).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
    }
    expect(await row()).toMatchObject({ state: "ready", asOf: null });
    if (!mappedUndergroundMining && !coalPossiblyMined) {
      expect((await row())?.value).toBe("No mapped mining/coal area returned; DEP's map may be incomplete. Confirm with DEP.");
      expect((await row())?.value).not.toMatch(/safe|unmined|eligible/i);
    }
  });
  it.each([
    { error: { code: 500 } }, { features: [], exceededTransferLimit: true }, {},
    { features: null }, { features: [{ attributes: { OBJECTID: "1", ID: 0 } }] },
    { features: [{ attributes: { OBJECTID: 1 } }] },
  ])("does not mistake a malformed or incomplete layer for an empty map: %j", async bad => {
    await load(depFetch(miningMatch, bad));
    expect(await stored()).toMatchObject({ status: "unavailable", reason: "bad_response", facts: {} });
    expect(await row()).toMatchObject({ value: null, state: "unavailable", followUp: "Ask DEP about mining conditions and coverage." });
  });
  it.each([503, 429])("retains the failure/cooldown path for HTTP %s", async status => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status, headers: { "Retry-After": "1800" } }));
    await load(fetchImpl);
    expect(await stored()).toMatchObject({ status: "unavailable", reason: status === 429 ? "rate_limit" : "source_error", retryAfter: new Date(NOW + (status === 429 ? 1800000 : 86400000)) });
    await load(fetchImpl, NOW + 1000);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("retains prior success and original dates when the same-address refresh fails", async () => {
    await load(depFetch());
    const old = await row();
    const later = NOW + 91 * 86400000;
    await load(async () => { throw new Error("private transport details"); }, later);
    expect(await row(later)).toMatchObject({ value: old!.value, checkedAt: old!.checkedAt, asOf: null, state: "stale", note: expect.stringContaining("Update unavailable; showing previously checked data") });
    expect(JSON.stringify(await stored())).not.toContain("private transport details");
  });
  it("shares one three-second deadline across the two queries", async () => {
    let time = NOW;
    const fetchImpl: typeof fetch = async () => { time += 1600; return Response.json(miningMatch); };
    await ensureHomeFacts(actor, searchId, homeId, { sources: [source()], fetchImpl, now: () => time });
    expect(await stored()).toMatchObject({ status: "unavailable", reason: "timeout", facts: {} });
  });
  it("shares the one-MiB response cap across both queries", async () => {
    const body = { features: [], ignored: "x".repeat(600000) };
    await load(depFetch(body, body));
    expect(await stored()).toMatchObject({ status: "unavailable", reason: "bad_response", facts: {} });
  });
  it("has a visible local gap without a point or with a disabled adapter", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await getDb().update(homes).set({ geocodeLatitude: null, geocodeLongitude: null }).where(eq(homes.id, homeId));
    await load(fetchImpl);
    expect(await row()).toMatchObject({ value: null, checkedAt: null, followUp: "Ask DEP about mining conditions and coverage." });
    expect(await stored()).toMatchObject({ reason: "no_context" });
    await getDb().delete(propertyFactSources).where(scope());
    await ensureHomeFacts(actor, searchId, homeId, { sources: [{ ...source(), enabled: false }], fetchImpl, now: () => NOW });
    expect(await stored()).toMatchObject({ status: "disabled", checkedAt: null });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("discards hostile extra fields at storage, DTO and rendered boundaries", async () => {
    await load(depFetch(hostileMatch));
    const record = await stored();
    expect(factsSchema.safeParse(record.facts).success).toBe(true);
    expect(hasForbiddenKeys(record.facts)).toBe(false);
    expect(factsSchema.parse(record.facts)["pa.mine"]?.value).toEqual({ mappedUndergroundMining: true, coalPossiblyMined: false });
    const result = await readHomeFacts(actor, searchId, homeId, { now: NOW });
    if (!result.ok) throw new Error(result.code);
    expect(propertyFactsDTOSchema.safeParse(result.value).success).toBe(true);
    expect(hasForbiddenKeys(result.value)).toBe(false);
    const html = renderToStaticMarkup(createElement(PropertyFactsPanel, { value: result.value, searchId, homeId }));
    expect(html).not.toMatch(/owner_1|schoolRating|ALR_VRA_VALB|rings|population|4502/);
  });

  it("default unit transport rejects an unmocked adapter call without reaching the network", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No live requests in tests"));
    try {
      const deps = await propertyFactsDeps();
      await ensureHomeFacts(actor, searchId, homeId, { ...deps, sources: [source()], now: () => NOW });
      expect(await stored()).toMatchObject({ status: "unavailable", facts: {} });
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
  it("withholds cached DEP facts immediately when an applicable adapter is disabled", async () => {
    await load(depFetch());
    const disabled = { ...source(), enabled: false };
    const catalog = vi.spyOn(sourceCatalog, "registeredSources").mockReturnValue([disabled]);
    try {
      // Read before a worker can clear the stored success: current policy is authoritative.
      expect.soft(await row(NOW + 1000)).toMatchObject({ value: null, followUp: "Ask DEP about mining conditions and coverage." });
      expect((await stored()).status).toBe("ready");
      await ensureHomeFacts(actor, searchId, homeId, { sources: [disabled], fetchImpl: depFetch(), now: () => NOW + 1000 });
      expect(await stored()).toMatchObject({ status: "disabled", reason: "disabled", facts: {} });
    } finally { catalog.mockRestore(); }
  });
});
