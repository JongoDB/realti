import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prepareWildfire, parseWildfireCsv, decodeWildfireCountyCsv } from "../../scripts/property-facts/prepare-wildfire";
import { wildfireDataSchema, wildfireBytesHash } from "../../lib/property-facts/wildfire-data";
import { hasForbiddenKeys } from "../../lib/property-facts/model";
import input from "./fixtures/wildfire-input.json";

const fetchedAt = "2026-11-12T12:00:00.000Z";
const prepare = (csv = input.csv, fields = input.fieldsCsv) => prepareWildfire(Buffer.from(csv, "latin1"), Buffer.from(fields, "utf8"), fetchedAt);

describe("docs/specs/property-facts.md — USFS county preparation", () => {
  it("decodes Latin-1, preserves leading zeros and DC blank, and keeps only BP", () => {
    expect(Buffer.from(input.csv, "latin1").includes(0xf1)).toBe(true);
    expect(decodeWildfireCountyCsv(Buffer.from(input.csv, "latin1")).flat()).toContain("Doña Ana County, NM");
    const bundle = prepare();
    expect(bundle.rows).toEqual([
      { countyFips: "01001", meanAnnualBurnProbability: 0 },
      { countyFips: "11001", meanAnnualBurnProbability: null },
      { countyFips: "35013", meanAnnualBurnProbability: 0.000311434 },
      { countyFips: "39161", meanAnnualBurnProbability: 0.000000627 },
      { countyFips: "42101", meanAnnualBurnProbability: 0.000076708 },
    ]);
    expect(bundle.manifest).toMatchObject({ modelPeriod: "2020–2022", artifactPeriod: "2026-06-15", units: "Mean annual burn probability (fraction, 0–1)", verifiedAt: fetchedAt });
    expect(bundle.manifest.inputs[0].sha256).toBe(input.sha256);
    expect(wildfireBytesHash(Buffer.from(input.csv, "latin1"))).toBe(input.sha256);
    expect(bundle.manifest.inputs[1].sha256).toBe(createHash("sha256").update(Buffer.from(input.fieldsCsv)).digest("hex"));
    expect(hasForbiddenKeys(bundle)).toBe(false);
    expect(JSON.stringify(bundle)).not.toMatch(/RPS_MEAN|RANK|TOTAL_HOUSING|TOTAL_BUILDINGS|Doña|SYNTHETIC zero row/);
  });
  function changeProbability(value: string) {
    const rows = parseWildfireCsv(input.csv);
    const index = rows[0].indexOf("BP_MEAN");
    rows.at(-1)![index] = value;
    return rows.map(row => row.map(value => `"${value.replaceAll('"', '""')}"`).join(",")).join("\r\n");
  }
  it.each(["", "  ", "\t"])("retains %j as null, never zero", value => {
    expect(prepare(changeProbability(value)).rows[0].meanAnnualBurnProbability).toBeNull();
  });
  it.each(["0", "0.0", "1", "1e-7"])("accepts finite fractional probability %s", value => {
    expect(prepare(changeProbability(value)).rows[0].meanAnnualBurnProbability).toBe(Number(value));
  });
  it.each(["-1", "-9999", "NaN", "Infinity", "1.01", "1e999", "unknown", "0x1", "1%", "1e-999"])("rejects invalid probability %s", value => {
    expect(() => prepare(changeProbability(value))).toThrow("Invalid USFS burn probability");
  });
  it.each(["header", "missing-column", "units", "meaning", "duplicate", "bad-fips", "truncated"])("fails closed on %s", change => {
    let csv = input.csv, fields = input.fieldsCsv;
    if (change === "header") csv = csv.replace("BP_MEAN,", "BP_NEW,");
    if (change === "missing-column") csv = csv.slice(0, csv.lastIndexOf(",")) + "\r\n";
    if (change === "units") fields = fields.replace("fraction", "percent");
    if (change === "meaning") fields = fields.replace("arithmetic mean", "sum");
    if (change === "duplicate") csv += csv.split("\r\n")[1] + "\r\n";
    if (change === "bad-fips") csv = csv.replace("11001,", "DC11001,");
    if (change === "truncated") csv += '"unclosed';
    expect(() => prepare(csv, fields)).toThrow();
  });
  it("rejects duplicate normalized keys and handles quoted newlines/escaped quotes", () => {
    const csv = input.csv + input.csv.split("\r\n").at(-2)!.replace(/^1001,/, "01001,") + "\r\n";
    expect(() => prepare(csv)).toThrow();
    expect(parseWildfireCsv('a,b\r\n"comma, newline\nquote""",0\r\n')).toEqual([["a", "b"], ['comma, newline\nquote"', "0"]]);
    expect(() => parseWildfireCsv('"closed"junk,0')).toThrow();
  });
  it("rejects tampering, unknown data fields and wrong input manifests", () => {
    for (const mutate of [
      (bundle: ReturnType<typeof prepare>) => { bundle.rows[0].meanAnnualBurnProbability = 0.5; },
      (bundle: ReturnType<typeof prepare>) => { Object.assign(bundle.rows[0], { RPS_MEAN: 2 }); },
      (bundle: ReturnType<typeof prepare>) => { bundle.manifest.inputs[0].filename = "other.csv"; },
    ]) {
      const bundle = prepare(); mutate(bundle);
      expect(wildfireDataSchema.safeParse(bundle).success).toBe(false);
    }
  });
  it("ships a checked reduced bundle with DC null and no synthetic zero", () => {
    const raw = readFileSync("data/property-facts/wildfire.json", "utf8");
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(1024 * 1024);
    const bundle = wildfireDataSchema.parse(JSON.parse(raw));
    expect(bundle.rows).toHaveLength(3144);
    expect(bundle.rows.find(row => row.countyFips === "11001")?.meanAnnualBurnProbability).toBeNull();
    expect(bundle.rows.filter(row => row.meanAnnualBurnProbability === 0)).toEqual([]);
    expect(bundle.rows.find(row => row.countyFips === "39161")?.meanAnnualBurnProbability).toBe(0.000000627);
    expect(bundle.manifest.sha256).toBe(createHash("sha256").update(JSON.stringify(bundle.rows)).digest("hex"));
    expect(JSON.parse(readFileSync("data/property-facts/wildfire.manifest.json", "utf8"))).toEqual(bundle.manifest);
    expect(bundle.rows.every(row => Object.keys(row).sort().join(",") === "countyFips,meanAnnualBurnProbability")).toBe(true);
    expect(hasForbiddenKeys(bundle)).toBe(false);
  });
});

describe("docs/specs/property-facts.md — offline USFS preparation command", () => {
  it("writes checked reductions and deletes raw inputs only after successful validation", async () => {
    const { mkdtemp, mkdir, writeFile, readFile, access, rm, symlink } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { resolve, join } = await import("node:path");
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const root = await mkdtemp(join(tmpdir(), "realti-wildfire-prep-"));
    try {
      const rawDir = join(root, ".property-facts-raw"); await mkdir(rawDir);
      const countyFile = join(rawDir, "WRC_V2_County_Summary_2026.csv");
      const fieldsFile = join(rawDir, "WRC_V2_SummaryTableFieldDescriptions.csv");
      const out = join(root, "reduced.json"), manifest = join(root, "reduced.manifest.json");
      const command = [resolve("node_modules/tsx/dist/cli.mjs"), resolve("scripts/property-facts/prepare-wildfire.ts"), "--input", countyFile, "--fields", fieldsFile, "--out", out, "--fetched-at", fetchedAt];
      const execute = () => promisify(execFile)(process.execPath, command, { cwd: root, env: localNodeEnv(), timeout: 20000 });
      const writeInputs = async () => {
        await writeFile(countyFile, Buffer.from(input.csv, "latin1"));
        await writeFile(fieldsFile, input.fieldsCsv);
      };
      await writeInputs();
      expect((await execute()).stdout).toContain("Prepared 5 counties; 1 blank probabilities; raw inputs deleted.");
      const saved = await readFile(out, "utf8");
      expect(wildfireDataSchema.parse(JSON.parse(saved)).rows).toHaveLength(5);
      expect(JSON.parse(await readFile(manifest, "utf8"))).toEqual(JSON.parse(saved).manifest);
      await expect(access(countyFile)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(fieldsFile)).rejects.toMatchObject({ code: "ENOENT" });
      await writeInputs();
      await writeFile(countyFile, input.csv.replace("BP_MEAN,", "never-print-raw-input,"));
      let diagnostic = "";
      await execute().then(() => { throw new Error("Expected validation failure"); }, error => { diagnostic = error.stderr; });
      expect(diagnostic).toContain("Changed USFS county headers");
      expect(diagnostic).not.toContain("never-print-raw-input");
      expect(await readFile(out, "utf8")).toBe(saved);
      await expect(access(countyFile)).resolves.toBeUndefined();
      await writeInputs();
      // Resolving both output paths before writing must reject aliases safely.
      await rm(manifest); await symlink(countyFile, manifest);
      await expect(execute()).rejects.toMatchObject({ stderr: expect.stringContaining("Manifest output must not alias") });
      expect(await readFile(out, "utf8")).toBe(saved);
      await rm(manifest);
      const outside = join(root, "outside.csv"); await writeFile(outside, input.csv);
      await rm(countyFile); await symlink(outside, countyFile);
      await expect(execute()).rejects.toMatchObject({ stderr: expect.stringContaining("Raw inputs must be in ignored") });
      expect(await readFile(outside, "utf8")).toBe(input.csv);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 90_000);
});
