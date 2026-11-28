import { after } from "next/server";
import { and, eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import * as censusTransport from "../../app/s/[searchId]/homes/census-transport";
import * as factsTransport from "../../app/s/[searchId]/homes/property-facts-transport";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import type { PropertyFactSource, SourceResult } from "../../lib/property-facts/model";
import * as catalog from "../../lib/property-facts/sources";
import { nationalSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { propertyFactsElement } from "../helpers/property-facts-tree";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const hostileKeys = ["ALR_VRA_VALB", "POPULATION", "ownername", "crimeScore", "schoolRating", "mailing_care_of", "Population_Served_Count", "owner_1", "SOVI_SCORE", "RESL_SCORE"] as const;
function hostileRecords(origin: "STORED" | "ADAPTER") {
  const fields = Object.fromEntries(hostileKeys.map(key => [key, `RLT54_${origin}_${key.toUpperCase()}_PRIVATE`]));
  return [{ rows: [fields, { nested: [[{ ...fields }]] }] }];
}
const forbiddenKey = /^(demographics|population.*|race|ethnicity|income|medianincome|agedistribution|religion|disability|crime.*|safetyscore|neighborhoodscore|schoolrating|schoolrank|testscores|greatschools|sovi.*|resl.*|.*vra.*|riskscore|riskratng|riskvalue|femanririskrating|ealvalpe|ealvalt|ealvalb|rpsmean|owner.*|opaowner|ownfrst|ownlast|previousowner|mail.*|careof|homesteadexemption|vacancy|renter.*|tenant.*|applicant.*|contractor.*|coordinates|latitude|longitude|geocodelatitude|geocodelongitude|inputkey|attemptid|leaseuntil)$/i;

describe("docs/specs/property-facts.md — actual page privacy boundary", () => {
  afterEach(() => vi.restoreAllMocks());

  it("property-facts.md: panel exposes parcel facts and no people data", async () => {
    const { db, mailer } = await resetApp();
    const actor = await insertUser("privacy-page@example.com");
    const search = await createSearch(actor.id, "Privacy proof");
    if (!search.ok) throw new Error(search.code);
    const home = await saveHome(actor.id, search.searchId, { url: "https://example.com/privacy-proof", facts: publicAddress });
    if (!home.ok) throw new Error(home.code);
    await signIn(actor.email, mailer);
    const { searchId } = search;
    const { homeId } = home;
    const checkedAt = new Date().toISOString();
    const safeArea = "PUBLIC FLOOD AREA 54";
    const flood = nationalSources.find(source => source.id === "fema.flood")!;
    const nri = nationalSources.find(source => source.id === "fema.nri")!;
    const water = nationalSources.find(source => source.id === "epa.water")!;
    const provenance = (source: PropertyFactSource) => ({
      publisher: source.publisher, sourceUrl: source.sourceUrl, sourceRecordId: "public-record-54",
      area: source.id === nri.id
        ? { kind: "tract" as const, id: "42101000500", name: null }
        : { kind: "point" as const, id: null, name: source.id === flood.id ? safeArea : "Public water service area" },
      period: { value: "2007-01-17", precision: "day" as const }, datasetVersion: source.datasetVersion,
      modeled: source.id !== flood.id, retrievedAt: checkedAt,
    });
    const safeWaterFacts: SourceResult["facts"] = {
      "water.supply": { key: "water.supply", value: { outcome: "likely_public", systems: [{ pwsid: "PA1510001", name: "Public water system", providerType: null, modelMethod: null, createdDate: null }] }, provenance: provenance(water) },
    };
    const adapterRecords = hostileRecords("ADAPTER");
    const storedRecords = hostileRecords("STORED");
    // Unknown adapter output is deliberately cast at this external-data boundary so the
    // production parser, rather than the fixture's TypeScript shape, decides what survives.
    const hostileAdapterResult = {
      status: "ready", facts: {
        "nri.buildingLossRate": { key: "nri.buildingLossRate", value: 0.00043, provenance: provenance(nri), records: adapterRecords },
      },
    };
    const adapterLoad = vi.fn(async () => hostileAdapterResult as unknown as SourceResult);
    const sources: PropertyFactSource[] = [
      { ...flood, enabled: true, load: async () => ({ status: "ready", facts: { "flood.zone": { key: "flood.zone", value: [{ dfirmId: "420757", zone: "X", sfha: false, subtype: null, versionId: null, sourceCitation: null, panels: [{ panelId: "4207570183G", effectiveDate: "2007-01-17" }] }], provenance: provenance(flood) } } }) },
      { ...nri, enabled: true, load: adapterLoad },
      { ...water, enabled: true, load: async () => ({ status: "ready", facts: safeWaterFacts }) },
    ];
    // The reader must consult the same enabled catalog as the facts worker.
    vi.spyOn(catalog, "registeredSources").mockReturnValue(sources);
    const noLiveFetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Privacy proof forbids live lookups"));
    vi.spyOn(censusTransport, "censusFetch").mockResolvedValue(fixtureFetch());
    vi.spyOn(factsTransport, "propertyFactsDeps").mockResolvedValue({ sources, fetchImpl: noLiveFetch });
    const callbacks: (() => Promise<void>)[] = [];
    vi.mocked(after).mockImplementation(callback => { callbacks.push(callback as () => Promise<void>); });
    const detail = () => HomeDetailPage({ params: Promise.resolve({ searchId, homeId }), searchParams: Promise.resolve({}) });

    // Exercise the actual detail page's Census -> after() -> adapter -> persistence path.
    await detail();
    expect(callbacks).toHaveLength(1);
    await callbacks.shift()!();
    const sourceRows = await db.select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId));
    expect(adapterLoad).toHaveBeenCalledOnce();
    expect(sourceRows.find(source => source.sourceId === nri.id)).toMatchObject({ status: "unavailable", reason: "bad_response", facts: {} });
    expect(sourceRows.find(source => source.sourceId === flood.id)?.facts["flood.zone"]).toMatchObject({ value: [{ zone: "X" }] });

    // Simulate a legacy writer bypassing today's write-time parser. Keep the real engine's
    // input key, source version, dates and successful value, so masking cannot pass merely
    // because this record belongs to an obsolete address or a disabled source.
    const hostileStoredFacts = { ...safeWaterFacts, importedRecords: storedRecords };
    const waterScope = and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, water.id));
    await db.update(propertyFactSources).set({ facts: hostileStoredFacts }).where(waterScope);
    expect((await db.select().from(propertyFactSources).where(waterScope))[0].facts).toEqual(hostileStoredFacts);

    const page = await detail();
    const panel = propertyFactsElement(page);
    const actualProps = panel.props;
    const actualRows = actualProps.value.groups.flatMap(group => group.rows);
    // These controls require nonempty, persisted public facts in the real page's panel.
    expect(actualProps.searchId).toBe(searchId);
    expect(actualProps.homeId).toBe(homeId);
    expect(actualRows.find(row => row.key === "flood.zone")).toMatchObject({ value: "X", state: "ready", area: safeArea, asOf: "2007-01-17", checkedAt });
    expect(actualRows.find(row => row.key === "water.supply")?.state).toBe("unavailable");
    const html = renderToStaticMarkup(page);
    const panelHtml = renderToStaticMarkup(panel);
    // Capture only the actual client panel props, not household notes or the entire page.
    const serialized = JSON.stringify(actualProps);
    expect(panelHtml).toContain(safeArea);
    expect(html).toContain(safeArea);
    expect(serialized).toContain(safeArea);
    expect(panelHtml).toContain("Source: FEMA National Flood Hazard Layer");

    const inspectKeys = (value: unknown) => {
      if (Array.isArray(value)) { value.forEach(inspectKeys); return; }
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        expect.soft(key.replace(/[^a-z0-9]/gi, ""), `actual panel prop key ${key}`).not.toMatch(forbiddenKey);
        inspectKeys(child);
      }
    };
    inspectKeys(JSON.parse(serialized));
    for (const key of hostileKeys) {
      expect.soft(serialized.toLowerCase(), `serialized actual panel props exclude ${key}`).not.toContain(key.toLowerCase());
      expect.soft(html.toLowerCase(), `actual page HTML excludes ${key}`).not.toContain(key.toLowerCase());
      for (const origin of ["ADAPTER", "STORED"] as const) {
        const marker = `RLT54_${origin}_${key.toUpperCase()}_PRIVATE`;
        expect.soft(serialized, `serialized actual panel props exclude ${marker}`).not.toContain(marker);
        expect.soft(html, `actual page HTML excludes ${marker}`).not.toContain(marker);
      }
    }
    expect(noLiveFetch).not.toHaveBeenCalled();
    // Reading the page must neither erase the hostile fixture nor conceal a write in after().
    expect((await db.select().from(propertyFactSources).where(waterScope))[0].facts).toEqual(hostileStoredFacts);
    expect(callbacks).toHaveLength(1);
  });
});
