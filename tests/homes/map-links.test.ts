import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { getHome, saveHome } from "../../lib/homes/commands";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

// docs/specs/property-map.md (RLT-190, option A1).
async function api() {
  const path = "../../lib/homes/map-links";
  const loaded = await import(path).catch(() => ({})) as Partial<typeof import("../../lib/homes/map-links")>;
  expect(loaded.mapLinks, "mapLinks is exported").toBeTypeOf("function");
  return loaded as typeof import("../../lib/homes/map-links");
}

describe("docs/specs/property-map.md", () => {
  it("uses the stored point with satellite and traffic layers and falls back to the address", async () => {
    const { mapLinks } = await api();
    expect(mapLinks({ point: { latitude: 39.952583123, longitude: -75.163611987 }, address: "1400 John F Kennedy Blvd, Philadelphia, PA 19107" })).toEqual({
      kind: "layers",
      satellite: "https://www.google.com/maps/@?api=1&map_action=map&center=39.952583%2C-75.163612&zoom=18&basemap=satellite",
      traffic: "https://www.google.com/maps/@?api=1&map_action=map&center=39.952583%2C-75.163612&zoom=15&layer=traffic",
    });
    const query = "https://www.google.com/maps/search/?api=1&query=1400%20John%20F%20Kennedy%20Blvd%2C%20Philadelphia%2C%20PA%2019107";
    // Without a point there is one search link: the search form takes no basemap or layer.
    expect(mapLinks({ point: null, address: "1400 John F Kennedy Blvd, Philadelphia, PA 19107" })).toEqual({ kind: "search", search: query });
    expect(mapLinks({ point: null, address: "   " })).toBeNull();
    expect(mapLinks({ point: null, address: null })).toBeNull();
    for (const bad of [{ latitude: Number.NaN, longitude: 0 }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }])
      expect(mapLinks({ point: bad, address: null })).toBeNull();
    // Every URL carries api=1 and nothing else about the household.
    const layers = mapLinks({ point: { latitude: 1, longitude: 2 }, address: "x" });
    if (layers?.kind !== "layers") throw new Error("layers");
    for (const url of [layers.satellite, layers.traffic]) {
      const parsed = new URL(url);
      expect(parsed.origin).toBe("https://www.google.com");
      expect(parsed.searchParams.get("api")).toBe("1");
    }
  });

  it("the home exposes only a point that is current for its address", async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Map search");
    if (!created.ok) throw new Error("search");
    const saved = await saveHome(buyer.id, created.searchId, { url: "https://example.com/listing/map", facts: { addressLine: "1400 John F Kennedy Blvd", city: "Philadelphia", state: "PA", zip: "19107" } });
    if (!saved.ok) throw new Error("save");
    const read = async () => { const home = await getHome(buyer.id, created.searchId, saved.homeId); if (!home.ok) throw new Error(home.code); return home.home.mapPoint; };
    expect(await read()).toBeNull();
    const [row] = await getDb().select().from(homes).where(eq(homes.id, saved.homeId));
    const resolved = { ...newLookup(Date.now()), status: "resolved" as const, resolvedAt: new Date().toISOString() };
    await getDb().update(homes).set({ geocodeLatitude: 39.9526, geocodeLongitude: -75.1636, jurisdictionAddressKey: addressKey(row), jurisdictionLookup: resolved }).where(eq(homes.id, saved.homeId));
    expect(await read()).toEqual({ latitude: 39.9526, longitude: -75.1636 });
    // A point resolved for an older address is not this home's location.
    await getDb().update(homes).set({ addressLine: "1 Penn Sq" }).where(eq(homes.id, saved.homeId));
    expect(await read()).toBeNull();
  });
});
