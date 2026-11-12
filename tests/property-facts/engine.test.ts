import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, memberships, propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { addressKey, newLookup, clearedJurisdictions } from "../../lib/jurisdictions/model";
import { ChainBudget } from "../../lib/property-facts/budget";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import * as catalog from "../../lib/property-facts/sources";
import { nationalSources } from "../../lib/property-facts/sources";
import type { PropertyFactSource, SourceResult } from "../../lib/property-facts/model";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const nri = () => nationalSources.find(s => s.id === "fema.nri")!;
const provenance = { publisher: "FEMA", sourceUrl: "https://www.fema.gov/", sourceRecordId: "42101000500", area: { kind: "tract" as const, id: "42101000500", name: null }, period: { value: "2025-12", precision: "month" as const }, datasetVersion: nri().datasetVersion, modeled: true, retrievedAt: new Date(NOW).toISOString() };
const success = (value = 0): SourceResult => ({ status: "ready", facts: { "nri.buildingLossRate": { key: "nri.buildingLossRate", value, provenance } } });
const source = (load: PropertyFactSource["load"]): PropertyFactSource => ({ ...nri(), enabled: true, load });
describe("docs/specs/property-facts.md — national engine, claims and authorized DTO", () => {
  let actor: string, search: string, home: string;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("facts-engine@example.com")).id;
    const s = await createSearch(actor, "Facts"); if (!s.ok) throw new Error("search"); search = s.searchId;
    const h = await saveHome(actor, search, { url: "https://example.com/home", facts: publicAddress }); if (!h.ok) throw new Error("home"); home = h.homeId;
    await resolveHome(actor, search, home, { fetchImpl: fixtureFetch() });
  });
  const rows = async (scheduled = false, now = NOW) => {
    // Seeded NRI/radon/water adapters are enabled for both writes and reads.
    const registry = vi.spyOn(catalog, "registeredSources").mockReturnValue(nationalSources.map(source => ["fema.nri", "epa.radon", "epa.water"].includes(source.id) ? { ...source, enabled: true } : source));
    const result = await readHomeFacts(actor, search, home, { scheduled, now });
    registry.mockRestore();
    if (!result.ok) throw new Error(result.code);
    return result.value.groups.flatMap(group => group.rows);
  };
  const stored = async () => (await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, home), eq(propertyFactSources.sourceId, "fema.nri"))))[0];
  it.each(["PA", "MD", "NC", "TX", "CA", "AK", "HI"])("national-only %s keeps every gap without optional packs, point, credentials or area data", async state => {
    await getDb().update(homes).set({ ...clearedJurisdictions, state }).where(eq(homes.id, home));
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(actor, search, home, { fetchImpl, now: () => NOW });
    const facts = await rows();
    for (const label of ["Flood zone", "Special Flood Hazard Area", "FEMA building-loss rate in this tract", "Wildfire in this county", "Radon zone in this county", "Transportation noise map", "Water supply", "Internet providers in this area", "Cell providers in this area", "Parcel ID", "Recorded parcel/building area", "Year built", "Assessor value/type", "Annual property tax/year", "Official state report card"]) expect(facts.some(row => row.label === label)).toBe(true);
    expect(facts.filter(row => row.key.startsWith("parcel.")).every(row => row.followUp.includes("assessor"))).toBe(true);
    expect(facts.find(row => row.key === "noise.map")).toMatchObject({ state: "ready", asOf: "Aviation/rail 2022; road 2023; map release 2026", checkedAt: "2026-11-12" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(JSON.stringify(facts)).not.toMatch(/geocodeLatitude|inputKey|leaseUntil|attemptId|contact the operator/);
  });
  it("requires membership and exact search/home scope, including family access", async () => {
    expect(await readHomeFacts(null, search, home)).toEqual({ ok: false, code: "unauthenticated" });
    expect((await readHomeFacts(actor, crypto.randomUUID(), home)).ok).toBe(false);
    await getDb().update(memberships).set({ role: "family" }).where(eq(memberships.userId, actor));
    expect((await readHomeFacts(actor, search, home)).ok).toBe(true);
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(null, search, home, { fetchImpl }); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("persists partial known zero and null with original provenance; a failing source does not block another", async () => {
    const good = source(async () => ({ ...success(), status: "partial", facts: { ...success().facts, "nri.buildingLossRate": success().facts["nri.buildingLossRate"]! } }));
    const bad: PropertyFactSource = { ...nationalSources.find(s => s.id === "epa.water")!, enabled: true, load: async () => { throw new Error("private URL"); } };
    await ensureHomeFacts(actor, search, home, { sources: [good, bad], now: () => NOW });
    expect(await stored()).toMatchObject({ status: "partial", checkedAt: new Date(NOW) });
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")).toMatchObject({ value: "Modeled building loss in this tract: about $0 per $100,000 of building value per year", asOf: "2025-12", checkedAt: new Date(NOW).toISOString() });
    expect((await rows()).find(r => r.key === "water.supply")?.state).toBe("unavailable");
  });
  it("coalesces concurrent leases and exposes scheduled checking without writing during a poll", async () => {
    expect((await rows(true)).some(r => r.state === "checking")).toBe(true);
    expect(await stored()).toBeUndefined();
    let release!: (result: SourceResult) => void;
    const load = vi.fn(() => new Promise<SourceResult>(resolve => { release = resolve; }));
    const deps = { sources: [source(load)], now: () => NOW };
    const running = ensureHomeFacts(actor, search, home, deps);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    await ensureHomeFacts(actor, search, home, deps);
    expect((await stored()).attemptId).toMatch(/^[a-f0-9-]{36}$/);
    expect((await stored()).leaseUntil).toEqual(new Date(NOW + 30000));
    expect((await rows(false, NOW + 31000)).find(r => r.key === "nri.buildingLossRate")?.state).toBe("checking");
    release(success()); await running;
    expect(load).toHaveBeenCalledOnce();
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")?.state).toBe("ready");
  });
  it.each(["address", "raw-equivalent", "geography", "census-status", "membership", "delete", "expired"])("discards late %s writes", async change => {
    let release!: (result: SourceResult) => void;
    let time = NOW;
    const load = vi.fn(() => new Promise<SourceResult>(resolve => { release = resolve; }));
    const running = ensureHomeFacts(actor, search, home, { sources: [source(load)], now: () => time });
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    if (change === "address") await getDb().update(homes).set({ addressLine: "Different street" }).where(eq(homes.id, home));
    if (change === "raw-equivalent") await getDb().update(homes).set({ city: " Philadelphia " }).where(eq(homes.id, home));
    if (change === "geography") await getDb().update(homes).set({ censusTractGeoid: "42101000600" }).where(eq(homes.id, home));
    if (change === "census-status") { const [h] = await getDb().select().from(homes).where(eq(homes.id, home)); await getDb().update(homes).set({ jurisdictionLookup: { ...h.jurisdictionLookup!, status: "unavailable" } }).where(eq(homes.id, home)); }
    if (change === "membership") await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, actor));
    if (change === "delete") await getDb().delete(homes).where(eq(homes.id, home));
    if (change === "expired") time += 31000;
    release(success()); await running;
    expect((await stored())?.status).not.toBe("ready");
  });
  it("reclaims an expired source lease and fences its former writer", async () => {
    let release!: (result: SourceResult) => void;
    let time = NOW;
    const old = ensureHomeFacts(actor, search, home, { sources: [source(() => new Promise(resolve => { release = resolve; }))], now: () => time });
    await vi.waitFor(async () => expect((await stored())?.status).toBe("pending"));
    time += 30001;
    await ensureHomeFacts(actor, search, home, { sources: [source(async () => success(0.001))], now: () => time });
    release(success(0.9)); await old;
    expect((await stored()).facts).toMatchObject({ "nri.buildingLossRate": { value: 0.001 } });
  });
  it("masks old production address edits immediately and retains prior success when a same-input refresh fails", async () => {
    await ensureHomeFacts(actor, search, home, { sources: [source(async () => success())], now: () => NOW });
    await getDb().update(propertyFactSources).set({ expiresAt: new Date(NOW - 1) }).where(eq(propertyFactSources.homeId, home));
    await ensureHomeFacts(actor, search, home, { sources: [source(async () => { throw new Error("down"); })], now: () => NOW + 1 });
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")).toMatchObject({ value: expect.stringContaining("$0"), note: expect.stringContaining("Update unavailable; showing previously checked data"), checkedAt: new Date(NOW).toISOString() });
    await getDb().execute(sql`update homes set address_line = 'changed by old code' where id = ${home}`);
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")?.value).toBeNull();
  });
  it("does not use live Census claims or stale address context; terminal failures still allow links", async () => {
    await getDb().update(homes).set({ jurisdictionAddressKey: addressKey(publicAddress), jurisdictionLookup: { ...newLookup(NOW), leaseUntil: new Date(NOW + 10000).toISOString() } }).where(eq(homes.id, home));
    const load = vi.fn(async () => success());
    await ensureHomeFacts(actor, search, home, { sources: [source(load)], now: () => NOW }); expect(load).not.toHaveBeenCalled();
  });
  it("positive schemas reject unknown or people data from storage and adapters", async () => {
    await ensureHomeFacts(actor, search, home, { sources: [source(async () => ({ status: "ready", facts: { ...success().facts, POPULATION: 50 } } as unknown as SourceResult))], now: () => NOW });
    expect((await stored()).status).toBe("unavailable");
    await getDb().update(propertyFactSources).set({ facts: { ...success().facts, owner_1: "secret" }, status: "ready" }).where(eq(propertyFactSources.homeId, home));
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")?.value).toBeNull();
    expect(JSON.stringify(await rows())).not.toContain("secret");
  });
  it.each(["malformed", "oversize", "truncated", "error", "redirect", "429"])("bounds %s transport failure and observes cooldown", async failure => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      if (failure === "429") return new Response("", { status: 429, headers: { "Retry-After": "3600" } });
      if (failure === "redirect") return new Response("", { status: 302, headers: { location: "https://evil.test" } });
      if (failure === "malformed") return new Response("invalid json");
      if (failure === "oversize") return new Response("x".repeat(1048577));
      return Response.json(failure === "truncated" ? { exceededTransferLimit: true, features: [] } : { error: { message: "secret" } });
    });
    const adapter = source(async (_ctx, deps) => { await deps.fetchImpl("https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0/query?f=json"); return success(); });
    await ensureHomeFacts(actor, search, home, { sources: [adapter], fetchImpl, now: () => NOW });
    expect((await stored()).status).toBe("unavailable");
    expect((await stored()).retryAfter).toEqual(new Date(NOW + (failure === "429" ? 3600000 : 86400000)));
    await ensureHomeFacts(actor, search, home, { sources: [adapter], fetchImpl, now: () => NOW + 1000 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("invalidates only sources using the changed tract, and rejects hostile attribution URLs", async () => {
    const radon = nationalSources.find(s => s.id === "epa.radon")!;
    const countyLoad = vi.fn(async (): Promise<SourceResult> => ({ status: "ready", facts: { "radon.zone": { key: "radon.zone", value: 1, provenance: { ...provenance, sourceUrl: radon.sourceUrl, datasetVersion: radon.datasetVersion, area: { kind: "county", id: "42101", name: "Philadelphia County" } } } } }));
    const tractLoad = vi.fn(async () => success());
    const sources = [source(tractLoad), { ...radon, enabled: true, load: countyLoad }];
    await ensureHomeFacts(actor, search, home, { sources, now: () => NOW });
    await getDb().update(homes).set({ censusTractGeoid: "42101000600" }).where(eq(homes.id, home));
    await ensureHomeFacts(actor, search, home, { sources, now: () => NOW + 1 });
    expect(tractLoad).toHaveBeenCalledTimes(2);
    expect(countyLoad).toHaveBeenCalledOnce();
    expect((await rows()).find(r => r.key === "radon.zone")).toMatchObject({ value: expect.stringContaining("Modeled radon potential: Zone 1 in Philadelphia County"), area: "Philadelphia County" });
    const storedRow = await stored();
    await getDb().update(propertyFactSources).set({ facts: { ...success().facts, "nri.buildingLossRate": { ...success().facts["nri.buildingLossRate"], provenance: { ...provenance, sourceUrl: "https://evil.example/" } } } }).where(and(eq(propertyFactSources.homeId, home), eq(propertyFactSources.sourceId, storedRow.sourceId)));
    expect((await rows()).find(r => r.key === "nri.buildingLossRate")?.value).toBeNull();
    expect(JSON.stringify(await rows())).not.toContain("evil.example");
  });
  it("keeps a current Census point usable when state resolution is partial", async () => {
    const [h] = await getDb().select().from(homes).where(eq(homes.id, home));
    await getDb().update(homes).set({ ...clearedJurisdictions, geocodeLatitude: 39.95, geocodeLongitude: -75.16, jurisdictionAddressKey: addressKey(h), jurisdictionLookup: { ...h.jurisdictionLookup!, status: "partial" } }).where(eq(homes.id, home));
    const load = vi.fn<PropertyFactSource["load"]>(async (): Promise<SourceResult> => ({ status: "missing", reason: "no_match", facts: {} }));
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    await ensureHomeFacts(actor, search, home, { sources: [{ ...flood, enabled: true, load }], now: () => NOW });
    expect(load).toHaveBeenCalledOnce();
    expect(load.mock.calls[0][0].point).toEqual({ latitude: 39.95, longitude: -75.16 });
  });
  it("does not commit after the 24 second chain deadline and leaves sources not started due", async () => {
    let time = NOW;
    const load = vi.fn(async (): Promise<SourceResult> => { time += 24000; return success(); });
    const later = vi.fn(async (): Promise<SourceResult> => ({ status: "missing", reason: "no_dataset", facts: {} }));
    const sources = [source(load), ...nationalSources.filter(s => s.id !== "fema.nri").map(s => ({ ...s, enabled: true, load: later }))];
    await ensureHomeFacts(actor, search, home, { sources, now: () => time });
    expect(load).toHaveBeenCalledOnce();
    expect(later.mock.calls.length).toBeLessThan(sources.length - 1);
    const records = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, home));
    expect(records.some(r => r.status === "ready")).toBe(false);
    expect(records.length).toBeLessThan(sources.length);
  });
  it("refuses Regrid locally even when an injected adapter is enabled", async () => {
    const regrid = nationalSources.find(s => s.id === "regrid")!;
    const load = vi.fn(async (): Promise<SourceResult> => ({ status: "ready", facts: {} }));
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(actor, search, home, { sources: [{ ...regrid, enabled: true, load }], now: () => NOW, fetchImpl });
    expect(load).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled();
    const [record] = await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, home), eq(propertyFactSources.sourceId, "regrid")));
    expect(record.status).toBe("disabled");
  });

  it("rolls back final persistence if the chain budget expires before commit", async () => {
    let time = NOW;
    const budget = new ChainBudget(() => time, 24000);
    await expect(budget.database(async database => {
      await database.update(homes).set({ city: "Late result" }).where(eq(homes.id, home));
      time += 24000;
    })).rejects.toMatchObject({ reason: "timeout" });
    const [record] = await getDb().select().from(homes).where(eq(homes.id, home));
    expect(record.city).toBe("Philadelphia");
  });

});
