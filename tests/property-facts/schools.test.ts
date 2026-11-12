import { describe, expect, it } from "vitest";
import { createSearch } from "../../lib/searches/create-search";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { insertUser, resetApp } from "../helpers/db";
import { geographyFixture, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
describe("docs/specs/property-facts.md — moved Census school coverage", () => {
  it.each([
    { kinds: ["Unified", "Elementary"], expected: ["Unified fixture", "Elementary fixture"], gaps: 0 },
    { kinds: ["Unified", "Secondary"], expected: ["Unified fixture", "Secondary fixture"], gaps: 0 },
    { kinds: ["Unified", "Elementary", "Secondary"], expected: ["Unified fixture", "Elementary fixture", "Secondary fixture"], gaps: 0 },
    { kinds: ["Elementary", "Secondary"], expected: ["Elementary fixture", "Secondary fixture"], gaps: 0 },
    { kinds: ["Elementary"], expected: ["Elementary fixture"], gaps: 1 },
    { kinds: ["Secondary"], expected: ["Secondary fixture"], gaps: 1 },
    { kinds: [], expected: [], gaps: 1 },
  ])("retains $kinds without inventing coverage or dropping known districts", async ({ kinds, expected, gaps }) => {
    await resetApp();
    const actor = (await insertUser("schools-facts@example.com")).id;
    const search = await createSearch(actor, "Schools");
    if (!search.ok) throw new Error("search");
    const home = await saveHome(actor, search.searchId, { url: "https://example.com/schools", facts: publicAddress });
    if (!home.ok) throw new Error("home");
    const body = geographyFixture();
    const geo = body.result.addressMatches[0].geographies;
    for (const kind of ["Unified", "Elementary", "Secondary"]) {
      geo[`${kind} School Districts`] = kinds.includes(kind) ? [{ GEOID: "4200001", NAME: `${kind} fixture` }] : [];
    }
    await resolveHome(actor, search.searchId, home.homeId, { fetchImpl: async () => Response.json(body), now: () => NOW });
    const result = await readHomeFacts(actor, search.searchId, home.homeId, { now: NOW });
    if (!result.ok) throw new Error(result.code);
    const schoolRows = result.value.groups.find(group => group.label === "Schools")!.rows.filter(row => row.label !== "Official state report card");
    expect(schoolRows.filter(row => row.value !== null).map(row => row.value)).toEqual(expected);
    expect(schoolRows.filter(row => row.value === null)).toHaveLength(gaps);
    for (const row of schoolRows) {
      expect(row.source.url).toBe("https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html");
      expect(row.followUp).toMatch(/school district/);
      if (row.value) {
        expect(row.checkedAt).toBe("2026-11-12T12:00:00.000Z");
        expect(row.asOf).toBe("2026-11-12");
        expect(row.note).toContain("do not guarantee enrollment");
      }
    }
  });

  it.each([
    ["pa", "Future Ready PA Index", "https://www.futurereadypa.org/"],
    ["md", "Maryland Report Card", "https://reportcard.msde.maryland.gov/"],
    ["nc", "NC School Report Cards", "https://www.dpi.nc.gov/data-reports/school-report-cards"],
    ["split", null, null],
  ] as const)("uses only the reviewed state catalog link for %s, never a district deep link", async (state, label, url) => {
    await resetApp();
    const actor = (await insertUser("report-card@example.com")).id;
    const search = await createSearch(actor, "Report card");
    if (!search.ok) throw new Error("search");
    const home = await saveHome(actor, search.searchId, { url: "https://example.com/card", facts: publicAddress });
    if (!home.ok) throw new Error("home");
    let calls = 0;
    await resolveHome(actor, search.searchId, home.homeId, { fetchImpl: async () => { calls++; return Response.json(geographyFixture(state)); }, now: () => NOW });
    const result = await readHomeFacts(actor, search.searchId, home.homeId, { now: NOW });
    if (!result.ok) throw new Error(result.code);
    const row = result.value.groups.find(group => group.id === "schools")!.rows.find(row => row.key === "school.reportCard")!;
    expect(calls).toBe(1);
    expect(row.followUp).toBe("Ask the school district for its official state report card.");
    expect(row.asOf).toBeNull();
    if (label) expect(row).toMatchObject({ value: `Find this district on ${label}`, source: { label, url }, checkedAt: "2026-11-12", state: "ready", note: "Link verified 2026-11-12" });
    else expect(row).toMatchObject({ value: null, checkedAt: null, state: "missing" });
    expect(JSON.stringify(result.value)).not.toMatch(/rating|ranking|test.?scores|greatschools/i);
  });
});
