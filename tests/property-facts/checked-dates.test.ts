import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { getDb } from "../../lib/db/client";
import { homes, propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { clearedJurisdictions } from "../../lib/jurisdictions/model";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import type { FactRow, PropertyFactSource, SourceResult } from "../../lib/property-facts/model";
import { readHomeFacts } from "../../lib/property-facts/read";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import * as catalog from "../../lib/property-facts/sources";
import { nationalSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { textContent } from "../helpers/html";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00.000Z");
const nri = nationalSources.find(source => source.id === "fema.nri")!;
const success: SourceResult = {
  status: "ready", facts: { "nri.buildingLossRate": { key: "nri.buildingLossRate", value: 0, provenance: {
    publisher: nri.publisher, sourceUrl: nri.sourceUrl, sourceRecordId: "42101000500", area: { kind: "tract", id: "42101000500", name: null },
    period: { value: "2025-12", precision: "month" }, datasetVersion: nri.datasetVersion, modeled: true, retrievedAt: new Date(NOW).toISOString(),
  } } },
};

describe("docs/specs/property-facts.md — Checked dates represent actual source attempts (FIX1)", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("checked-dates@example.com")).id;
    const search = await createSearch(actor, "Checked dates");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/checked-dates", facts: publicAddress });
    if (!home.ok) throw new Error(home.code);
    homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch() });
  });
  const scope = (id = nri.id) => and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, id));
  const stored = async () => (await getDb().select().from(propertyFactSources).where(scope()))[0];
  async function row(key = "nri.buildingLossRate", scheduled = false): Promise<FactRow> {
    // The source under test is enabled; disabled-path cases override its worker separately.
    const registry = vi.spyOn(catalog, "registeredSources").mockReturnValue(nationalSources.map(source => source.id === nri.id ? { ...source, enabled: true } : source));
    const result = await readHomeFacts(actor, searchId, homeId, { scheduled, now: NOW });
    registry.mockRestore();
    if (!result.ok) throw new Error(result.code);
    const found = result.value.groups.flatMap(group => group.rows).find(candidate => candidate.key === key);
    if (!found) throw new Error(`Missing row ${key}`);
    return found;
  }
  function markup(fact: FactRow) {
    return textContent(renderToStaticMarkup(createElement(PropertyFactsPanel, {
      searchId, homeId, value: { groups: [{ id: "hazards", label: "Hazards", rows: [fact] }], checking: fact.state === "checking" },
    })));
  }
  async function expectNoCheckedDate(key = "nri.buildingLossRate", scheduled = false) {
    const fact = await row(key, scheduled);
    expect.soft(fact.checkedAt).toBeNull();
    expect.soft(markup(fact)).toContain("Checked: Not on file");
    expect.soft(markup(fact)).not.toContain("Checked 2026-11-12");
  }
  function live(load: PropertyFactSource["load"]): PropertyFactSource {
    return { ...nri, enabled: true, load };
  }
  it("unattempted scheduled rows have no Checked date in the DTO or rendered panel", async () => {
    expect(await stored()).toBeUndefined();
    await expectNoCheckedDate(undefined, true);
  });
  it("disabled FEMA/EPA/Regrid rows never acquire Checked dates, while BTS retains its reviewed link date", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW, fetchImpl, sources: nationalSources.map(source => ({ ...source, enabled: false })) });
    expect(fetchImpl).not.toHaveBeenCalled();
    for (const key of ["flood.zone", "nri.buildingLossRate", "radon.zone", "water.supply", "parcel.id"]) await expectNoCheckedDate(key);
    const records = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId));
    expect(records.length).toBeGreaterThan(0);
    expect.soft(records.every(record => record.checkedAt === null)).toBe(true);
    const bts = await row("noise.map");
    expect(bts.checkedAt).toBe("2026-11-12");
    expect(markup(bts)).toContain("Link verified 2026-11-12");
  });
  it("a no-context result does not claim a source check when load never ran", async () => {
    await getDb().update(homes).set(clearedJurisdictions).where(eq(homes.id, homeId));
    const load = vi.fn<PropertyFactSource["load"]>(async () => success);
    const fetchImpl = vi.fn<typeof fetch>();
    await ensureHomeFacts(actor, searchId, homeId, { sources: [live(load)], fetchImpl, now: () => NOW });
    expect(load).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled();
    expect.soft(await stored()).toMatchObject({ status: "missing", reason: "no_context", checkedAt: null });
    await expectNoCheckedDate();
  });
  it("an adapter reporting an absent dataset has no Checked date", async () => {
    const datasets = vi.fn(async () => null);
    const fetchImpl = vi.fn<typeof fetch>();
    const load = vi.fn<PropertyFactSource["load"]>(async (_context, deps) => {
      await deps.datasets(nri.id);
      return { status: "missing", reason: "no_dataset", facts: {} };
    });
    await ensureHomeFacts(actor, searchId, homeId, { sources: [live(load)], datasets, fetchImpl, now: () => NOW });
    expect(load).toHaveBeenCalledOnce(); expect(datasets).toHaveBeenCalledOnce(); expect(fetchImpl).not.toHaveBeenCalled();
    expect.soft(await stored()).toMatchObject({ status: "missing", reason: "no_dataset", checkedAt: null });
    await expectNoCheckedDate();
  });
  it.each([
    ["disabled", null], ["disabled", "disabled"], ["missing", "no_context"], ["missing", "no_dataset"],
  ] as const)("masks historical fictitious Checked dates on %s/%s", async (status, reason) => {
    await ensureHomeFacts(actor, searchId, homeId, { sources: [{ ...nri, enabled: false }], now: () => NOW });
    await getDb().update(propertyFactSources).set({ status, reason, checkedAt: new Date(NOW), attemptedAt: new Date(NOW) }).where(scope());
    await expectNoCheckedDate();
  });
  it("an interrupted claim's attemptedAt is not a source Checked date", async () => {
    await ensureHomeFacts(actor, searchId, homeId, { sources: [{ ...nri, enabled: false }], now: () => NOW });
    await getDb().update(propertyFactSources).set({ status: "pending", reason: null, checkedAt: null, attemptedAt: new Date(NOW), attemptId: crypto.randomUUID(), leaseUntil: new Date(NOW + 30000), retryAfter: null }).where(scope());
    expect((await row()).state).toBe("checking");
    await expectNoCheckedDate();
  });
  it("a real failed HTTP lookup retains its last source attempt date in storage, DTO and rendered text", async () => {
    let time = NOW;
    const fetchImpl = vi.fn<typeof fetch>(async () => { time += 1000; return new Response(null, { status: 503 }); });
    const adapter = live(async (_context, deps) => { await deps.fetchImpl(`${nri.allowedUrls[0]}?f=json`); return success; });
    await ensureHomeFacts(actor, searchId, homeId, { sources: [adapter], fetchImpl, now: () => time });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(await stored()).toMatchObject({ status: "unavailable", checkedAt: new Date(time), attemptedAt: new Date(NOW) });
    const fact = await row();
    expect(fact.checkedAt).toBe(new Date(time).toISOString());
    expect(markup(fact)).toContain("Checked 2026-11-12");
  });
  it.each(["http_failure", "no_dataset"] as const)("a refresh ending in %s retains prior success and its original source/check dates", async failure => {
    await ensureHomeFacts(actor, searchId, homeId, { sources: [live(async () => success)], now: () => NOW });
    await getDb().update(propertyFactSources).set({ expiresAt: new Date(NOW - 1) }).where(scope());
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
    const refresh = live(async (_context, deps) => {
      if (failure === "http_failure") await deps.fetchImpl(`${nri.allowedUrls[0]}?f=json`);
      return { status: "missing", reason: "no_dataset", facts: {} };
    });
    await ensureHomeFacts(actor, searchId, homeId, { sources: [refresh], fetchImpl, now: () => NOW + 86400000 });
    expect(await stored()).toMatchObject({ checkedAt: new Date(NOW), facts: success.facts });
    const fact = await row();
    expect(fact).toMatchObject({ checkedAt: new Date(NOW).toISOString(), asOf: "2025-12", note: expect.stringContaining("Update unavailable; showing previously checked data") });
    expect(markup(fact)).toContain("Checked 2026-11-12");
    expect(markup(fact)).not.toContain("Checked 2026-11-13");
  });
});
