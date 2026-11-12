import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prepareRadon } from "../../scripts/property-facts/prepare-radon";
import input from "./fixtures/radon-input.json";
import mapping from "../../scripts/property-facts/radon-county-mapping.json";

describe("docs/specs/property-facts.md — EPA radon preparation", () => {
  const raw = { data: input.data };
  const census = "STATE|STATEFP|COUNTYFP|COUNTYNS|COUNTYNAME|CLASSFP|FUNCSTAT\nAL|01|001|00161526|Autauga County|H1|A\nAL|01|003|00161527|Baldwin County|H1|A\nPA|42|101|01209187|Philadelphia County|H6|C\n";
  const names = new Set(input.data.filter(r => /^[123]$/.test(r.Zone)).map(r => r["County,State"]));
  const reviewed = { ...mapping, mapping: mapping.mapping.filter(r => names.has(r.epaName)), gaps: mapping.gaps.filter(r => names.has(r.epaName)) };
  it("keeps only reviewed county FIPS and zones, retaining source periods and hash evidence", () => {
    const result = prepareRadon(JSON.stringify(raw), census, reviewed, "2026-11-12T12:00:00.000Z");
    expect(result.rows).toEqual([{ countyFips: "01001", zone: 2 }, { countyFips: "01003", zone: 3 }, { countyFips: "42101", zone: 3 }]);
    expect(result.manifest).toMatchObject({ modelPeriod: "1993", artifactPeriod: "2024-06", units: "EPA radon zone (1, 2, 3)", geographyVersion: "Census counties 2020; no successor assignment", verifiedAt: "2026-11-12T12:00:00.000Z" });
    expect(result.manifest.inputs.every(i => /^[a-f0-9]{64}$/.test(i.sha256))).toBe(true);
  });
  it.each(["header", "zone", "duplicate", "unreviewed", "wrong-fips"])("fails closed on %s rather than preparing guessed data", change => {
    const altered = structuredClone(raw);
    const map = structuredClone(reviewed);
    if (change === "header") Object.assign(altered.data[2], { Unexpected: "field" });
    if (change === "zone") altered.data[2].Zone = "9";
    if (change === "duplicate") altered.data.push(altered.data[2]);
    if (change === "unreviewed") map.mapping = [];
    if (change === "wrong-fips") map.mapping[0].countyFips = "99999";
    expect(() => prepareRadon(JSON.stringify(altered), census, map, "2026-11-12T12:00:00.000Z")).toThrow();
  });
  it("ships a reduced bundle below 256 KiB with no raw or people fields", () => {
    const file = readFileSync("data/property-facts/radon.json", "utf8");
    expect(Buffer.byteLength(file)).toBeLessThanOrEqual(256 * 1024);
    const bundle = JSON.parse(file);
    expect(bundle.rows.length).toBeGreaterThan(3000);
    expect(bundle.rows.some((r: { countyFips: string }) => /^09/.test(r.countyFips) || ["02063", "02066"].includes(r.countyFips))).toBe(false);
    expect(bundle.rows.every((r: object) => Object.keys(r).sort().join(",") === "countyFips,zone")).toBe(true);
  });
});
