import { readFile, writeFile, unlink, realpath } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { countyInputUrl, radonInputUrl, radonDataSchema, radonRowsSchema, sha256 } from "../../lib/property-facts/radon-data";

const rawRow = z.strictObject({ "County,State": z.string().min(1), "COUNTY LABEL": z.string(), STATE: z.string(), Region: z.string(), Zone: z.string() });
const mappingSchema = z.strictObject({
  schemaVersion: z.literal(1), censusUrl: z.literal(countyInputUrl), reviewedAt: z.iso.date(),
  mapping: z.array(z.strictObject({ epaName: z.string().min(1), epaLabel: z.string().min(1), countyFips: z.string().regex(/^\d{5}$/), censusName: z.string().min(1) })),
  gaps: z.array(z.strictObject({ epaName: z.string().min(1), epaLabel: z.string().min(1), reason: z.string().min(1) })),
});
export function prepareRadon(raw: string, census: string, reviewedRaw: string, fetchedAt: string, mappingCommit: string) {
  if (!/^[a-f0-9]{40}$/.test(mappingCommit)) throw new Error("A reviewed 40-character mapping commit SHA is required");
  const rows = z.strictObject({ data: z.array(rawRow) }).parse(JSON.parse(raw.replace(/^\uFEFF/, ""))).data;
  const map = mappingSchema.parse(JSON.parse(reviewedRaw));
  const key = (name: string, label: string) => JSON.stringify([name, label]);
  const names = [...map.mapping, ...map.gaps].map(row => key(row.epaName, row.epaLabel));
  if (new Set(names).size !== names.length || new Set(map.mapping.map(row => row.countyFips)).size !== map.mapping.length) throw new Error("Duplicate mapping");
  const lines = census.trim().split(/\r?\n/);
  if (lines.shift() !== "STATE|STATEFP|COUNTYFP|COUNTYNS|COUNTYNAME|CLASSFP|FUNCSTAT") throw new Error("Changed Census headers");
  const counties = new Map<string, string>();
  for (const line of lines) {
    const fields = line.split("|");
    if (fields.length !== 7 || !/^\d{2}$/.test(fields[1]) || !/^\d{3}$/.test(fields[2])) throw new Error("Invalid Census row");
    const id = fields[1] + fields[2];
    if (counties.has(id)) throw new Error("Duplicate Census key");
    counties.set(id, fields[4]);
  }
  const byName = new Map(map.mapping.map(row => [key(row.epaName, row.epaLabel), row]));
  const gaps = new Set(map.gaps.map(row => key(row.epaName, row.epaLabel)));
  const seen = new Set<string>();
  const reduced: z.infer<typeof radonRowsSchema> = [];
  let omittedRows = 0;
  for (const row of rows) {
    if (row.Zone === "." && row["COUNTY LABEL"] === "no data" && row.STATE === "no data") continue;
    const rowKey = key(row["County,State"], row["COUNTY LABEL"]);
    if (!/^[123]$/.test(row.Zone) || seen.has(rowKey)) throw new Error("Invalid zone or duplicate EPA key");
    seen.add(rowKey);
    if (gaps.has(rowKey)) { omittedRows++; continue; }
    const entry = byName.get(rowKey);
    if (!entry || counties.get(entry.countyFips) !== entry.censusName) throw new Error("Unreviewed county mapping");
    reduced.push({ countyFips: entry.countyFips, zone: Number(row.Zone) as 1 | 2 | 3 });
  }
  if (names.some(name => !seen.has(name))) throw new Error("Reviewed row absent from input");
  reduced.sort((a, b) => a.countyFips.localeCompare(b.countyFips));
  return radonDataSchema.parse({ schemaVersion: 1, rows: reduced, manifest: {
    publisher: "US Environmental Protection Agency", inputs: [
      { url: radonInputUrl, filename: "radon-zones-202406.json", sha256: sha256(raw) },
      { url: countyInputUrl, filename: "national_county2020.txt", sha256: sha256(census) },
      { url: `https://github.com/JongoDB/realti/blob/${mappingCommit}/scripts/property-facts/radon-county-mapping.json`, filename: "radon-county-mapping.json", sha256: sha256(reviewedRaw) },
    ], modelPeriod: "1993", artifactPeriod: "2024-06", fetchedAt, verifiedAt: fetchedAt,
    units: "EPA radon zone (1, 2, 3)", geographyVersion: "Census counties 2020; no successor assignment", outputSchemaVersion: 1,
    attribution: "EPA Map of Radon Zones (1993); June 2024 JSON. EPA recommends testing every home for radon, in every zone.",
    terms: "Public federal EPA and Census data; no endorsement. https://www.epa.gov/web-policies-and-procedures/epa-disclaimers",
    toolVersions: { node: process.versions.node, preparation: "realti-radon-1" }, sha256: sha256(JSON.stringify(reduced)), omittedRows,
  } });
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: "string" }, counties: { type: "string" }, mapping: { type: "string", default: "scripts/property-facts/radon-county-mapping.json" }, out: { type: "string", default: "data/property-facts/radon.json" }, "fetched-at": { type: "string" }, "mapping-commit": { type: "string" } } });
  if (!values.input || !values.counties || !values["fetched-at"] || !values["mapping-commit"]) throw new Error("Require --input, --counties, --fetched-at and --mapping-commit; downloads must be in .property-facts-raw/");
  // macOS resolves /var through /private/var. Compare physical paths and reject
  // symlinked inputs escaping the ignored directory or an output aliasing an input.
  const inputs = await Promise.all([values.input, values.counties].map(file => realpath(file)));
  const rawDirectory = await realpath(".property-facts-raw");
  const outputPath = await realpath(values.out).catch(async error => {
    if (error.code !== "ENOENT") throw error;
    return resolve(await realpath(dirname(values.out)), basename(values.out));
  });
  if (inputs.some(file => dirname(file) !== rawDirectory) || inputs.includes(outputPath)) throw new Error("Raw inputs must be in ignored .property-facts-raw/");
  if (basename(values.input) !== "radon-zones-202406.json" || basename(values.counties) !== "national_county2020.txt") throw new Error("Unexpected input filename");
  const [raw, census, reviewed] = await Promise.all([readFile(inputs[0], "utf8"), readFile(inputs[1], "utf8"), readFile(values.mapping, "utf8")]);
  const result = prepareRadon(raw, census, reviewed, values["fetched-at"], values["mapping-commit"]);
  const output = JSON.stringify(result, null, 2) + "\n";
  if (Buffer.byteLength(output) > 256 * 1024) throw new Error("Reduced radon file exceeds 256 KiB");
  await writeFile(outputPath, output);
  const manifestPath = outputPath.replace(/\.json$/, "") + ".manifest.json";
  const existingManifest = await realpath(manifestPath).catch(error => { if (error.code !== "ENOENT") throw error; return manifestPath; });
  if (inputs.includes(existingManifest) || existingManifest === outputPath) throw new Error("Manifest output must not alias an input or the reduced data");
  await writeFile(existingManifest, JSON.stringify(result.manifest, null, 2) + "\n");
  await Promise.all(inputs.map(file => unlink(file)));
  console.info(`Prepared ${result.rows.length} counties; ${result.manifest.omittedRows} explicit gaps; raw inputs deleted.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void main().catch(error => {
  const message = error instanceof z.ZodError ? error.issues.map(issue => `${issue.path.join(".") || "input"}: ${issue.code}`).join("; ")
    : error instanceof SyntaxError ? "Input is not valid JSON" : error instanceof Error ? error.message : "Invalid preparation input";
  console.error(`radon_preparation_failed: ${message}`); process.exitCode = 1;
});
