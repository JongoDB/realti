import { readFile, writeFile, unlink, realpath } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { sha256 } from "../../lib/property-facts/prepared-data";
import { wildfireBytesHash, wildfireCountyFile, wildfireDataSchema, wildfireFieldsFile, wildfireInputUrl } from "../../lib/property-facts/wildfire-data";

const countyHeader = "GEOID,STUSPS,NAME,STATE_NAME,STATEFP,COUNTYFP,COUNTYNS,TOTAL_LAND_AREA,LA_FRACTION_ME,LA_FRACTION_IE,LA_FRACTION_DE,LA_FRACTION_WTZ,LA_FRACTION_OWTZ,LA_FRACTION_W,TOTAL_BUILDINGS,BUILDINGS_FRACTION_ME,BUILDINGS_FRACTION_IE,BUILDINGS_FRACTION_DE,TOTAL_HOUSING_UNITS,HU_FRACTION_ME,HU_FRACTION_IE,HU_FRACTION_DE,BP_MEAN,BP_STATE_RANK,BP_NATIONAL_RANK,CRPS_MEAN,CRPS_STATE_RANK,CRPS_NATIONAL_RANK,RPS_MEAN,RISK_STATE_RANK,RISK_NATIONAL_RANK,WHP_MEAN,WHP_STATE_RANK,WHP_NATIONAL_RANK,EA_HUEXPOSED,EA_HUEXPOSED_STATE_RANK,EA_HUEXPOSED_NATIONAL_RANK,EA_HUEXPOSED_FRACTION_IE,EA_HUEXPOSED_FRACTION_DE,EA_HURISK,EA_HURISK_STATE_RANK,EA_HURISK_NATIONAL_RANK,EA_HURISK_FRACTION_IE,EA_HURISK_FRACTION_DE".split(",");
const bpDescription = "The arithmetic mean of annual burn probability values across all pixels in the Direct, Indirect and Wildfire Transmission zones within the buffered jurisdictional boundary. Pixels in the Minimal Exposure Zone or those not in any mapped risk reduction zone are excluded from this calculation. BP is referred to as Wildfire Likelihood in the Wildfire Risk to Communities web application.";

// CSV supports quoted commas/newlines and escaped quotes. A malformed or truncated
// row fails instead of shifting BP_MEAN onto an unrelated provider column.
export function parseWildfireCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === "," || c === "\n" || c === "\r") {
      row.push(field); field = ""; closed = false;
      if (c !== ",") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        rows.push(row); row = [];
      }
    } else if (c === '"' && !closed && field === "") quoted = true;
    else {
      if (c === '"' || closed) throw new Error("Malformed USFS CSV");
      field += c;
    }
  }
  if (quoted) throw new Error("Truncated USFS CSV");
  if (field !== "" || row.length || closed) { row.push(field); rows.push(row); }
  return rows;
}
export function decodeWildfireCountyCsv(raw: Buffer): string[][] {
  return parseWildfireCsv(raw.toString("latin1"));
}
export function prepareWildfire(raw: Buffer, fields: Buffer, fetchedAt: string) {
  const rows = decodeWildfireCountyCsv(raw);
  if (JSON.stringify(rows.shift()) !== JSON.stringify(countyHeader)) throw new Error("Changed USFS county headers");
  const descriptions = parseWildfireCsv(fields.toString("utf8").replace(/^\uFEFF/, ""));
  const fieldHeader = ["", "", "Column on Worksheet", ...Array(11).fill("")];
  if (JSON.stringify(descriptions.shift()) !== JSON.stringify(fieldHeader) || descriptions.some(row => row.length !== 14)) throw new Error("Changed USFS field-description headers");
  const bp = descriptions.filter(row => row[1] === "BP_MEAN");
  const geoid = descriptions.filter(row => row[1] === "GEOID");
  if (bp.length !== 1 || bp[0][6] !== "fraction" || bp[0][7] !== bpDescription || geoid.length !== 1 || geoid[0][6] !== "NA" || geoid[0][7].trim() !== "Geographic identifier") throw new Error("Changed USFS fields or units");
  const reduced = rows.map(row => {
    if (row.length !== countyHeader.length || !/^\d{1,5}$/.test(row[0])) throw new Error("Invalid USFS county row");
    const value = row[countyHeader.indexOf("BP_MEAN")].trim();
    // Number('') is zero: blanks must be handled before numeric conversion.
    if (value !== "" && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) throw new Error("Invalid USFS burn probability");
    const probability = value === "" ? null : Number(value);
    if (probability !== null && (!Number.isFinite(probability) || probability < 0 || probability > 1 || probability === 0 && /[1-9]/.test(value.split(/[eE]/)[0]))) throw new Error("Invalid USFS burn probability");
    return { countyFips: row[0].padStart(5, "0"), meanAnnualBurnProbability: probability };
  }).sort((a, b) => a.countyFips.localeCompare(b.countyFips));
  if (!reduced.length) throw new Error("Empty USFS county input");
  return wildfireDataSchema.parse({ schemaVersion: 1, rows: reduced, manifest: {
    publisher: "US Forest Service", inputs: [
      { url: wildfireInputUrl, filename: wildfireCountyFile, sha256: wildfireBytesHash(raw) },
      { url: wildfireInputUrl, filename: wildfireFieldsFile, sha256: wildfireBytesHash(fields) },
    ], modelPeriod: "2020–2022", artifactPeriod: "2026-06-15", fetchedAt, verifiedAt: fetchedAt,
    units: "Mean annual burn probability (fraction, 0–1)", geographyVersion: "USFS 2026 buffered county summaries; no successor assignment", outputSchemaVersion: 1,
    attribution: "Dillon, Gregory K.; Lazarz, Mitchell T.; Karau, Eva C.; Story, Scott J.; Pohl, Kelly A. 2024. Wildfire Risk to Communities: Community Wildfire Risk Reduction Zones for the United States. Updated 15 June 2026. Fort Collins, CO: Forest Service Research Data Archive. https://doi.org/10.2737/RDS-2024-0030",
    terms: "USFS federally funded data may be used without additional permission or fees. Modeled data carry error and uncertainty; no warranty of accuracy, reliability or completeness. Not a replacement for locally calibrated assessments. https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030",
    notes: "BP_MEAN is the mean for buffered county Direct, Indirect and Wildfire Transmission zones; excludes Minimal Exposure and unmapped pixels, not a home probability. DC (11001) is blank and retained as null. The published 2024, 2025 and 2026 county files contain no numeric zeros; minimum positive is 0.000000627 (FIPS 39161). Tests use a clearly labeled synthetic zero row, never included in the production bundle. Archive SHA-256: e0410bd525dc73ccda984634cb230fe3c88a6fef57d01993c2288497e96e45c6.",
    toolVersions: { node: process.versions.node, preparation: "realti-wildfire-1" }, sha256: sha256(JSON.stringify(reduced)), omittedRows: 0,
  } });
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: "string" }, fields: { type: "string" }, out: { type: "string", default: "data/property-facts/wildfire.json" }, "fetched-at": { type: "string" } } });
  if (!values.input || !values.fields || !values["fetched-at"]) throw new Error("Require --input, --fields and --fetched-at; downloads must be in .property-facts-raw/");
  const inputs = await Promise.all([values.input, values.fields].map(file => realpath(file)));
  const rawDirectory = await realpath(".property-facts-raw");
  const outputPath = await realpath(values.out).catch(async error => {
    if (error.code !== "ENOENT") throw error;
    return resolve(await realpath(dirname(values.out)), basename(values.out));
  });
  if (inputs.some(file => dirname(file) !== rawDirectory) || inputs.includes(outputPath)) throw new Error("Raw inputs must be in ignored .property-facts-raw/");
  if (basename(values.input) !== basename(wildfireCountyFile) || basename(values.fields) !== basename(wildfireFieldsFile)) throw new Error("Unexpected input filename");
  const manifestPath = outputPath.replace(/\.json$/, "") + ".manifest.json";
  const manifestOutput = await realpath(manifestPath).catch(error => { if (error.code !== "ENOENT") throw error; return manifestPath; });
  if (inputs.includes(manifestOutput) || manifestOutput === outputPath) throw new Error("Manifest output must not alias an input or the reduced data");
  const [raw, fields] = await Promise.all(inputs.map(file => readFile(file)));
  const result = prepareWildfire(raw, fields, values["fetched-at"]);
  const output = JSON.stringify(result, null, 2) + "\n";
  if (Buffer.byteLength(output) > 1024 * 1024) throw new Error("Reduced wildfire file exceeds 1 MiB");
  await writeFile(outputPath, output);
  await writeFile(manifestOutput, JSON.stringify(result.manifest, null, 2) + "\n");
  await Promise.all(inputs.map(file => unlink(file)));
  console.info(`Prepared ${result.rows.length} counties; ${result.rows.filter(row => row.meanAnnualBurnProbability === null).length} blank probabilities; raw inputs deleted.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void main().catch(error => {
  const message = error instanceof z.ZodError ? error.issues.map(issue => `${issue.path.join(".") || "input"}: ${issue.code}`).join("; ") : error instanceof Error ? error.message : "Invalid preparation input";
  console.error(`wildfire_preparation_failed: ${message}`); process.exitCode = 1;
});
