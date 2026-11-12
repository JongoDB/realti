import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import type { PropertyFactSource, SourceResult } from "../../lib/property-facts/model";
import { readHomeFacts } from "../../lib/property-facts/read";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import * as catalog from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const DAY = 86400000;
const original = catalog.nationalSources.find(source => source.id === "fema.nri")!;
function success(): SourceResult {
  return { status: "ready", facts: { "nri.buildingLossRate": { key: "nri.buildingLossRate", value: 0, provenance: {
    publisher: original.publisher, sourceUrl: original.sourceUrl, sourceRecordId: "42101000500",
    area: { kind: "tract", id: "42101000500", name: null }, period: { value: "2025-12", precision: "month" },
    datasetVersion: original.datasetVersion, modeled: true, retrievedAt: new Date(NOW).toISOString(),
  } } } };
}
describe("docs/specs/property-facts.md — RLT-113 source policy", () => {
  let actor: string, searchId: string, homeId: string;
  let current: PropertyFactSource;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("source-policy@example.com")).id;
    const search = await createSearch(actor, "Source policy"); if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/source-policy", facts: publicAddress });
    if (!home.ok) throw new Error(home.code);
    homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch(), now: () => NOW });
    current = { ...original, enabled: true, load: async () => success() };
    vi.spyOn(catalog, "registeredSources").mockImplementation(() => [current]);
  });
  const stored = async () => (await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, original.id))))[0];
  async function row(now = NOW, scheduled = false) {
    const result = await readHomeFacts(actor, searchId, homeId, { now, scheduled });
    if (!result.ok) throw new Error(result.code);
    return result.value.groups.flatMap(group => group.rows).find(row => row.key === "nri.buildingLossRate")!;
  }
  it("current disabled registration hides a cached success before any worker and clears it on the next run", async () => {
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    expect(await row()).toMatchObject({ value: expect.stringContaining("$0"), state: "ready" });
    const load = vi.fn(current.load);
    current = { ...current, enabled: false, load };
    expect.soft(await row(NOW + 1000, true)).toMatchObject({ value: null, state: "missing", asOf: null, checkedAt: null, followUp: "Ask your insurance agent." });
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + 1000, fetchImpl });
    expect.soft(await stored()).toMatchObject({ status: "disabled", reason: "disabled", facts: {}, checkedAt: null, expiresAt: null, attemptId: null, leaseUntil: null });
    expect(load).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("a second facts run writes nothing when all current sources are already disabled with empty facts", async () => {
    vi.mocked(catalog.registeredSources).mockReturnValue(catalog.nationalSources.map(source => ({ ...source, enabled: false })));
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    const before = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId)).orderBy(propertyFactSources.sourceId);
    expect(before).toHaveLength(catalog.nationalSources.length);
    expect(before.every(row => row.status === "disabled" && Object.keys(row.facts).length === 0)).toBe(true);
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + 1000 });
    const after = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId)).orderBy(propertyFactSources.sourceId);
    expect(after).toEqual(before);
  });
  it("clears cached facts from a historical disabled row instead of skipping it", async () => {
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    await getDb().update(propertyFactSources).set({ status: "disabled", reason: "disabled" }).where(eq(propertyFactSources.homeId, homeId));
    current = { ...current, enabled: false };
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + 1000 });
    expect(await stored()).toMatchObject({ status: "disabled", reason: "disabled", facts: {}, checkedAt: null, attemptedAt: new Date(NOW + 1000) });
  });
  it("BTS keeps its reviewed local link while the shared policy disables its online adapter", async () => {
    current = catalog.nationalSources.find(source => source.id === "bts.noise")!;
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    const result = await readHomeFacts(actor, searchId, homeId, { now: NOW, scheduled: true });
    if (!result.ok) throw new Error(result.code);
    expect(result.value.groups.flatMap(group => group.rows).find(row => row.key === "noise.map")).toMatchObject({
      value: catalog.btsCatalog.label, source: { label: catalog.btsCatalog.label, url: catalog.btsCatalog.url },
      asOf: catalog.btsCatalog.years, checkedAt: catalog.btsCatalog.verifiedAt, state: "ready",
    });
  });
  it.each([
    ["bad_response", undefined, DAY], ["ambiguous", undefined, DAY], ["no_match", undefined, DAY],
    ["rate_limit", 60 * 1000, 15 * 60 * 1000], ["rate_limit", 60 * 60 * 1000, 60 * 60 * 1000],
    ["rate_limit", undefined, 15 * 60 * 1000],
  ] as const)("partial %s retains valid fields and retries after the failed part's cooldown", async (reason, requested, wait) => {
    const partial: SourceResult = { ...success(), status: "partial", reason, ...(requested ? { retryAfter: new Date(NOW + requested).toISOString() } : {}) };
    const load = vi.fn(async () => partial);
    current = { ...current, load };
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    expect.soft(await stored()).toMatchObject({ status: "partial", reason, facts: success().facts, retryAfter: new Date(NOW + wait), expiresAt: null });
    expect.soft(await row()).toMatchObject({ value: expect.stringContaining("$0"), asOf: "2025-12", checkedAt: new Date(NOW).toISOString() });
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + wait - 1 });
    expect.soft(load).toHaveBeenCalledOnce();
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + wait + 1 });
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("partial known-null without a failed part keeps the normal source TTL", async () => {
    const partial: SourceResult = { status: "partial", facts: { "nri.buildingLossRate": { ...success().facts["nri.buildingLossRate"]!, value: null } } };
    const load = vi.fn(async () => partial);
    current = { ...current, load };
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW });
    expect(await stored()).toMatchObject({ status: "partial", reason: null, retryAfter: null, expiresAt: new Date(NOW + current.refreshMs), facts: partial.facts });
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + DAY + 1 });
    expect(load).toHaveBeenCalledOnce();
  });
});
