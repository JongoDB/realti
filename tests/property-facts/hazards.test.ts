import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { getDb } from "../../lib/db/client";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { nationalSources } from "../../lib/property-facts/sources";
import { hasForbiddenKeys } from "../../lib/property-facts/model";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
import zones from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-zones.json";
import panels from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-panels.json";
import nri from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-nri.json";
const fetchImpl: typeof fetch = async input => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/28/query")) return Response.json(zones.response);
  if (url.pathname.endsWith("/3/query")) return Response.json(panels.response);
  if (url.pathname.endsWith("/0/query")) return Response.json({ ...nri.response, features: nri.response.features.map(f => ({ attributes: { ...f.attributes, ALR_VRA_VALB: "discarded-nri-field", EAL_VALB: "discarded-nri-field" } })) });
  throw new Error("unknown fixture URL");
};

describe("docs/specs/property-facts.md — RLT-50a hazards", () => {
  beforeEach(async () => { await resetApp(); });
  it("Matched FIRM date, building-loss-only rate and county radon retain provenance", async () => {
    const actor = (await insertUser("hazards@example.com")).id;
    const search = await createSearch(actor, "Hazards"); if (!search.ok) throw new Error(search.code);
    const home = await saveHome(actor, search.searchId, { url: "https://example.com/hazards", facts: publicAddress }); if (!home.ok) throw new Error(home.code);
    await resolveHome(actor, search.searchId, home.homeId, { fetchImpl: fixtureFetch() });
    await ensureHomeFacts(actor, search.searchId, home.homeId, {
      now: () => NOW, fetchImpl, sources: nationalSources.filter(s => ["fema.flood", "fema.nri", "epa.radon"].includes(s.id)),
    });
    const result = await readHomeFacts(actor, search.searchId, home.homeId, { now: NOW }); if (!result.ok) throw new Error(result.code);
    const rows = result.value.groups.flatMap(g => g.rows);
    expect(rows.find(r => r.key === "flood.zone")).toMatchObject({ value: "X", asOf: "2007-01-17", checkedAt: "2026-11-12T12:00:00.000Z" });
    expect(rows.find(r => r.key === "nri.buildingLossRate")).toMatchObject({ value: "Modeled building loss in this tract: about $43 per $100,000 of building value per year", asOf: "December 2025", checkedAt: "2026-11-12T12:00:00.000Z" });
    expect(rows.find(r => r.key === "radon.zone")).toMatchObject({ value: "Modeled radon potential: Zone 3 in Philadelphia County.", asOf: "1993", followUp: expect.stringContaining("testing every home") });
    const stored = await getDb().select().from(propertyFactSources);
    expect(JSON.stringify(stored)).not.toMatch(/ALR_VRA|EAL_VALB/);
    expect(stored.every(s => s.status === "ready")).toBe(true);
    expect(hasForbiddenKeys(stored.map(s => s.facts))).toBe(false);
    expect(hasForbiddenKeys(result.value)).toBe(false);
    const html = renderToStaticMarkup(createElement(PropertyFactsPanel, { value: result.value, searchId: search.searchId, homeId: home.homeId }));
    expect(JSON.stringify(result.value) + html).not.toMatch(/ALR_VRA|EAL_VALB|discarded-nri-field/);
    expect(html).toContain("about $43 per $100,000 of building value per year");
  });
});

describe("docs/specs/property-facts.md — hazard DTO, failure bounds and copy", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp(); actor = (await insertUser("hazard-rows@example.com")).id;
    const s = await createSearch(actor, "Rows"); if (!s.ok) throw new Error(s.code); searchId = s.searchId;
    const h = await saveHome(actor, searchId, { url: "https://example.com/hazard-rows", facts: publicAddress }); if (!h.ok) throw new Error(h.code); homeId = h.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch() });
  });
  async function rows(now = NOW) {
    const result = await readHomeFacts(actor, searchId, homeId, { now }); if (!result.ok) throw new Error(result.code);
    return result.value.groups.flatMap(group => group.rows);
  }
  it("renders each boundary record with its own date, source, DFIRM and FIRM panel", async () => {
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [flood], now: () => NOW, fetchImpl: async input => {
      if (String(input).includes("/28/query?")) return Response.json({ features: [...zones.response.features, { attributes: { ...zones.response.features[0].attributes, FLD_ZONE: "AE", SFHA_TF: "T", DFIRM_ID: "42045C" } }] });
      return fetchImpl(input);
    } });
    const projected = await rows();
    const zonesOnly = projected.filter(row => row.key === "flood.zone");
    expect(zonesOnly).toHaveLength(2);
    expect(zonesOnly.find(row => row.value === "X")).toMatchObject({ asOf: "2007-01-17", note: expect.stringContaining("4207570183G"), source: { url: zones.source } });
    expect(zonesOnly.find(row => row.value === "AE")).toMatchObject({ asOf: "2009-11-18", note: expect.stringContaining("42045C0150F") });
    expect(zonesOnly.every(row => row.note?.includes("Boundary overlap: confirm with FEMA"))).toBe(true);
    expect(projected.filter(row => row.key === "flood.sfha").map(row => row.value).sort()).toEqual(["No", "Yes"]);
    expect(projected.filter(row => row.key === "flood.sfha").map(row => row.label).sort()).toEqual(["Special Flood Hazard Area · Zone AE", "Special Flood Hazard Area · Zone X"]);
  });
  it("keeps all distinct flood records within the source byte budget visible in the panel", async () => {
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [flood], now: () => NOW, fetchImpl: async input => {
      if (String(input).includes("/28/query?")) return Response.json({ features: Array.from({ length: 50 }, (_, i) => ({ attributes: { ...zones.response.features[0].attributes, FLD_ZONE: `A${i}` } })) });
      return fetchImpl(input);
    } });
    expect((await rows()).filter(row => row.key === "flood.zone")).toHaveLength(50);
  });
  it("does not expand cached flood records when their source is disabled", async () => {
    const policy = await import("../../lib/property-facts/sources");
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [flood], now: () => NOW, fetchImpl });
    const catalog = policy.registeredSources().map(source => source.id === flood.id ? { ...source, enabled: false } : source);
    const registration = vi.spyOn(policy, "registeredSources").mockReturnValue(catalog);
    try {
      expect((await rows()).filter(row => row.key === "flood.zone")).toEqual([expect.objectContaining({ value: null, asOf: null, checkedAt: null, state: "missing" })]);
      const stored = (await getDb().select().from(propertyFactSources)).find(source => source.sourceId === flood.id)!;
      expect(stored.facts["flood.zone"]).toMatchObject({ value: [{ zone: "X" }] });
    } finally { registration.mockRestore(); }
  });
  it.each(["source_error", "rate_limit"])("retains a partial zone and retries %s panels using the shared failure cooldown", async reason => {
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [flood], now: () => NOW, fetchImpl: async input => {
      if (String(input).includes("/3/query?")) {
        if (reason === "rate_limit") return new Response(null, { status: 429, headers: { "Retry-After": "3600" } });
        if (reason === "source_error") return new Response(null, { status: 503 });
        return Response.json({ features: [] });
      }
      return fetchImpl(input);
    } });
    const stored = (await getDb().select().from(propertyFactSources)).find(s => s.sourceId === flood.id)!;
    expect(stored).toMatchObject({ status: "partial", reason, retryAfter: new Date(NOW + (reason === "rate_limit" ? 3600000 : 86400000)), expiresAt: null });
    expect((await rows()).find(row => row.key === "flood.zone")).toMatchObject({ value: "X", asOf: null, note: expect.stringContaining("confirm the matching FIRM panel") });
  });
  it("uses the normal flood refresh for a completed lookup with absent panels", async () => {
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [flood], now: () => NOW, fetchImpl: async input => String(input).includes("/3/query?") ? Response.json({ features: [] }) : fetchImpl(input) });
    const stored = (await getDb().select().from(propertyFactSources)).find(s => s.sourceId === flood.id)!;
    expect(stored).toMatchObject({ status: "ready", reason: null, retryAfter: null, expiresAt: new Date(NOW + 30 * 86400000) });
    expect((await rows()).find(row => row.key === "flood.zone")).toMatchObject({ value: "X", asOf: null, state: "ready" });
  });
  it.each(["known", "gap"])("%s county radon carries the universal testing note and overdue source check", async kind => {
    if (kind === "gap") {
      const { homes } = await import("../../lib/db/schema");
      const { eq } = await import("drizzle-orm");
      const { addressKey, clearedJurisdictions } = await import("../../lib/jurisdictions/model");
      const [previous] = await getDb().select().from(homes).where(eq(homes.id, homeId));
      const address = { addressLine: "100 Example Rd", city: "Skagway", state: "AK", zip: "99840" };
      await getDb().update(homes).set({ ...clearedJurisdictions, ...address, jurisdictionLookup: { ...previous.jurisdictionLookup!, status: "partial" }, jurisdictionAddressKey: addressKey(address), jurisdictionState: "AK", stateFips: "02", countyFips: "02230", countyName: "Skagway Municipality", censusTractGeoid: null, geocodeLatitude: null, geocodeLongitude: null }).where(eq(homes.id, homeId));
    }
    await ensureHomeFacts(actor, searchId, homeId, { sources: nationalSources.filter(s => s.id === "epa.radon"), now: () => NOW });
    const radon = (await rows(NOW + 370 * 86400000)).find(row => row.key === "radon.zone")!;
    expect(radon).toMatchObject({ value: kind === "known" ? expect.stringContaining("Zone 3") : null, asOf: kind === "known" ? "1993" : null, note: expect.stringContaining("EPA JSON artifact 2024-06"), followUp: "Ask your inspector. EPA recommends testing every home for radon, in every zone." });
    expect(radon.note).toContain("Source check overdue");
  });
});
