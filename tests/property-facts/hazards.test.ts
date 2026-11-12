import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../lib/db/client";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { nationalSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
// Hand-checked City Hall public facts from docs/specs/property-facts.md (2026-11-12).
// Synthetic response shape until recorded public federal fixture is added; no private data.
const fetchImpl: typeof fetch = async input => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/28/query")) return Response.json({ features: [{ attributes: { FLD_ZONE: "X", SFHA_TF: "F", ZONE_SUBTY: "AREA OF MINIMAL FLOOD HAZARD", DFIRM_ID: "420757", VERSION_ID: "1", SOURCE_CIT: "STUDY1" } }] });
  if (url.pathname.endsWith("/3/query")) return Response.json({ features: [
    { attributes: { DFIRM_ID: "42045C", FIRM_PAN: "42045C0001", EFF_DATE: 1577836800000 } },
    { attributes: { DFIRM_ID: "420757", FIRM_PAN: "4207570183G", EFF_DATE: 1168992000000 } },
  ] });
  if (url.pathname.endsWith("/0/query")) return Response.json({ features: [{ attributes: { TRACTFIPS: "42101000500", NRI_VER: "December 2025", ALR_VALB: 0.0004263934, ALR_VRA_VALB: 9, EAL_VALB: 1000 } }] });
  throw new Error("unknown fixture URL");
};

describe("docs/specs/property-facts.md — RLT-50a hazards", () => {
  beforeEach(resetApp);
  it("Matched FIRM date, building-loss-only rate and county radon retain provenance", async () => {
    const actor = (await insertUser("hazards@example.com")).id;
    const search = await createSearch(actor, "Hazards"); if (!search.ok) throw new Error(search.code);
    const home = await saveHome(actor, search.searchId, { url: "https://example.com/hazards", facts: publicAddress }); if (!home.ok) throw new Error(home.code);
    await resolveHome(actor, search.searchId, home.homeId, { fetchImpl: fixtureFetch() });
    await ensureHomeFacts(actor, search.searchId, home.homeId, {
      now: () => NOW, fetchImpl, sources: nationalSources.filter(s => ["fema.flood", "fema.nri", "epa.radon"].includes(s.id)),
      datasets: async () => ({ schemaVersion: 1, rows: [{ countyFips: "42101", zone: 1 }] }),
    });
    const result = await readHomeFacts(actor, search.searchId, home.homeId, { now: NOW }); if (!result.ok) throw new Error(result.code);
    const rows = result.value.groups.flatMap(g => g.rows);
    expect(rows.find(r => r.key === "flood.zone")).toMatchObject({ value: "X", asOf: "2007-01-17", checkedAt: "2026-11-12T12:00:00.000Z" });
    expect(rows.find(r => r.key === "nri.buildingLossRate")).toMatchObject({ value: "Modeled building loss in this tract: about $43 per $100,000 of building value per year", asOf: "December 2025", checkedAt: "2026-11-12T12:00:00.000Z" });
    expect(rows.find(r => r.key === "radon.zone")).toMatchObject({ value: "Modeled radon potential: Zone 1 in Philadelphia County.", asOf: "1993", followUp: expect.stringContaining("testing every home") });
    const stored = await getDb().select().from(propertyFactSources);
    expect(JSON.stringify(stored)).not.toMatch(/ALR_VRA|EAL_VALB/);
    expect(stored.every(s => s.status === "ready")).toBe(true);
  });
});
