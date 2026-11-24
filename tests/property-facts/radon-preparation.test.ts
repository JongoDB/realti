import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { prepareRadon } from "../../scripts/property-facts/prepare-radon";
import { sha256 } from "../../lib/property-facts/radon-data";
import input from "./fixtures/radon-input.json";
import mapping from "../../scripts/property-facts/radon-county-mapping.json";

describe("docs/specs/property-facts.md — EPA radon preparation", () => {
  const raw = { data: input.data };
  const census = "STATE|STATEFP|COUNTYFP|COUNTYNS|COUNTYNAME|CLASSFP|FUNCSTAT\nAL|01|001|00161526|Autauga County|H1|A\nAL|01|003|00161527|Baldwin County|H1|A\nPA|42|101|01209187|Philadelphia County|H6|C\n";
  const names = new Set(input.data.filter(r => /^[123]$/.test(r.Zone)).map(r => r["County,State"]));
  const reviewed = { ...mapping, mapping: mapping.mapping.filter(r => names.has(r.epaName)), gaps: mapping.gaps.filter(r => names.has(r.epaName)) };
  it("keeps only reviewed county FIPS and zones, retaining source periods and hash evidence", () => {
    const result = prepareRadon(JSON.stringify(raw), census, JSON.stringify(reviewed), "2026-11-12T12:00:00.000Z", "ae367d8b3b313361388bb8d0cae4c689d243f103");
    expect(result.rows).toEqual([{ countyFips: "01001", zone: 2 }, { countyFips: "01003", zone: 3 }, { countyFips: "42101", zone: 3 }]);
    expect(result.manifest).toMatchObject({ modelPeriod: "1993", artifactPeriod: "2024-06", units: "EPA radon zone (1, 2, 3)", geographyVersion: "Census counties 2020; no successor assignment", verifiedAt: "2026-11-12T12:00:00.000Z" });
    expect(result.manifest.inputs.every(i => /^[a-f0-9]{64}$/.test(i.sha256))).toBe(true);
    expect(result.manifest.inputs[2].url).toBe("https://github.com/JongoDB/realti/blob/ae367d8b3b313361388bb8d0cae4c689d243f103/scripts/property-facts/radon-county-mapping.json");
  });
  it.each(["header", "zone", "duplicate", "unreviewed", "wrong-fips"])("fails closed on %s rather than preparing guessed data", change => {
    const altered = structuredClone(raw);
    const map = structuredClone(reviewed);
    if (change === "header") Object.assign(altered.data[2], { Unexpected: "field" });
    if (change === "zone") altered.data[2].Zone = "9";
    if (change === "duplicate") altered.data.push(altered.data[2]);
    if (change === "unreviewed") map.mapping = [];
    if (change === "wrong-fips") map.mapping[0].countyFips = "99999";
    expect(() => prepareRadon(JSON.stringify(altered), census, JSON.stringify(map), "2026-11-12T12:00:00.000Z", "ae367d8b3b313361388bb8d0cae4c689d243f103")).toThrow();
  });
  it("ships a reduced bundle below 256 KiB with no raw or people fields", () => {
    const file = readFileSync("data/property-facts/radon.json", "utf8");
    expect(Buffer.byteLength(file)).toBeLessThanOrEqual(256 * 1024);
    const bundle = JSON.parse(file);
    expect(bundle.manifest.inputs[2].sha256).toBe(sha256(readFileSync("scripts/property-facts/radon-county-mapping.json", "utf8")));
    expect(bundle.rows.length).toBeGreaterThan(3000);
    expect(JSON.parse(readFileSync("data/property-facts/radon.manifest.json", "utf8"))).toEqual(bundle.manifest);
    expect(bundle.manifest.inputs[2].url).toBe("https://github.com/JongoDB/realti/blob/radon-county-mapping-2026-11-12/scripts/property-facts/radon-county-mapping.json");
    expect(bundle.rows.some((r: { countyFips: string }) => /^09/.test(r.countyFips) || ["02063", "02066"].includes(r.countyFips))).toBe(false);
    expect(bundle.rows.every((r: object) => Object.keys(r).sort().join(",") === "countyFips,zone")).toBe(true);
  });
});

// Exercise the owner-run command as well as the pure reducer: it must write only the
// reduced artifact and remove the two ignored raw downloads after successful validation.
describe("docs/specs/property-facts.md — offline radon preparation command", () => {
  it("writes a validated reduction and deletes raw inputs after success", async () => {
    const { mkdtemp, mkdir, writeFile, readFile, access, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { resolve, join } = await import("node:path");
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const root = await mkdtemp(join(tmpdir(), "realti-radon-prep-"));
    try {
      const rawDir = join(root, ".property-facts-raw"); await mkdir(rawDir);
      const epaFile = join(rawDir, "radon-zones-202406.json"), censusFile = join(rawDir, "national_county2020.txt");
      const sample = input.data.find(row => row["County,State"] === "Philadelphia, PA")!;
      await writeFile(epaFile, JSON.stringify({ data: [sample] }));
      await writeFile(censusFile, "STATE|STATEFP|COUNTYFP|COUNTYNS|COUNTYNAME|CLASSFP|FUNCSTAT\nPA|42|101|01209187|Philadelphia County|H6|C\n");
      const mapFile = join(root, "mapping.json");
      await writeFile(mapFile, JSON.stringify({ ...mapping, mapping: mapping.mapping.filter(row => row.countyFips === "42101"), gaps: [] }));
      const outFile = join(root, "reduced.json");
      const command = [resolve("node_modules/tsx/dist/cli.mjs"), resolve("scripts/property-facts/prepare-radon.ts"), "--input", epaFile, "--counties", censusFile, "--mapping", mapFile, "--out", outFile, "--fetched-at", "2026-11-12T12:00:00.000Z", "--mapping-commit", "ae367d8b3b313361388bb8d0cae4c689d243f103"];
      const execute = () => promisify(execFile)(process.execPath, command, { cwd: root, env: localNodeEnv(), timeout: 15000 });
      const result = await execute();
      expect(result.stdout).toContain("Prepared 1 counties; 0 explicit gaps; raw inputs deleted.");
      const reduced = JSON.parse(await readFile(outFile, "utf8"));
      expect(reduced.rows).toEqual([{ countyFips: "42101", zone: 3 }]);
      expect(JSON.parse(await readFile(join(root, "reduced.manifest.json"), "utf8"))).toEqual(reduced.manifest);
      await expect(access(epaFile)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(censusFile)).rejects.toMatchObject({ code: "ENOENT" });
      const saved = await readFile(outFile, "utf8");
      await writeFile(epaFile, JSON.stringify({ data: [{ ...sample, Zone: "never-print-this-input" }] }));
      await writeFile(censusFile, "STATE|STATEFP|COUNTYFP|COUNTYNS|COUNTYNAME|CLASSFP|FUNCSTAT\nPA|42|101|01209187|Philadelphia County|H6|C\n");
      let diagnostic = "";
      await execute().then(() => { throw new Error("Expected validation failure"); }, error => { diagnostic = error.stderr; });
      expect(diagnostic).toContain("Invalid zone or duplicate EPA key");
      expect(diagnostic).not.toContain("never-print-this-input");
      expect(await readFile(outFile, "utf8")).toBe(saved);
      await expect(access(epaFile)).resolves.toBeUndefined();
      await expect(access(censusFile)).resolves.toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe("docs/specs/property-facts.md — reviewed historical county identities", () => {
  it("leaves the pre-split Skagway-Hoonah-Angoon area unmapped and retains reviewed boundary-preserving renames", () => {
    const bundle = JSON.parse(readFileSync("data/property-facts/radon.json", "utf8"));
    expect(bundle.rows.find((r: { countyFips: string }) => r.countyFips === "02230")).toBeUndefined();
    expect(mapping.gaps.some(r => r.epaName === "Skagway-Hoonah-Angoon, AK")).toBe(true);
    expect(mapping.mapping.find(r => r.epaName === "Wade Hampton, AK")).toMatchObject({ countyFips: "02158", censusName: "Kusilvak Census Area" });
    expect(mapping.mapping.find(r => r.epaName === "Shannon, SD")).toMatchObject({ countyFips: "46102", censusName: "Oglala Lakota County" });
    expect(bundle.rows.find((r: { countyFips: string }) => r.countyFips === "02158")).toBeDefined();
    expect(bundle.rows.find((r: { countyFips: string }) => r.countyFips === "46102")).toBeDefined();
  });
});
