import { z } from "zod";
import { createHash } from "node:crypto";
import { sha256 } from "./radon-data";

export const wildfireInputUrl = "https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/RDS-2024-0030_Supplements.zip";
export const wildfireCountyFile = "Supplements/Summaries/CSV/2026/WRC_V2_County_Summary_2026.csv";
export const wildfireFieldsFile = "Supplements/Summaries/CSV/WRC_V2_SummaryTableFieldDescriptions.csv";
export const wildfireBytesHash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
export const wildfireDatasetVersion = (manifest: { sha256: string; verifiedAt: string }) => sha256(JSON.stringify([manifest.sha256, manifest.verifiedAt]));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const wildfireRowsSchema = z.array(z.strictObject({
  countyFips: z.string().regex(/^\d{5}$/), meanAnnualBurnProbability: z.number().min(0).max(1).nullable(),
})).max(4000).superRefine((rows, ctx) => {
  if (new Set(rows.map(row => row.countyFips)).size !== rows.length) ctx.addIssue({ code: "custom", message: "Duplicate county FIPS" });
});
export const wildfireDataSchema = z.strictObject({
  schemaVersion: z.literal(1), rows: wildfireRowsSchema,
  manifest: z.strictObject({
    publisher: z.literal("US Forest Service"),
    inputs: z.array(z.strictObject({ url: z.literal(wildfireInputUrl), filename: z.string().min(1), sha256: hash })).length(2),
    modelPeriod: z.literal("2020–2022"), artifactPeriod: z.literal("2026-06-15"), fetchedAt: z.iso.datetime(), verifiedAt: z.iso.datetime(),
    units: z.literal("Mean annual burn probability (fraction, 0–1)"), geographyVersion: z.literal("USFS 2026 buffered county summaries; no successor assignment"), outputSchemaVersion: z.literal(1),
    attribution: z.string().min(1), terms: z.string().min(1), notes: z.string().min(1),
    toolVersions: z.strictObject({ node: z.string().min(1), preparation: z.literal("realti-wildfire-1") }), sha256: hash, omittedRows: z.number().int().min(0),
  }),
}).superRefine((data, ctx) => {
  if (sha256(JSON.stringify(data.rows)) !== data.manifest.sha256 || Buffer.byteLength(JSON.stringify(data)) > 1024 * 1024) ctx.addIssue({ code: "custom", message: "Wildfire checksum or size mismatch" });
  if (data.manifest.inputs[0].filename !== wildfireCountyFile || data.manifest.inputs[1].filename !== wildfireFieldsFile) ctx.addIssue({ code: "custom", message: "Unexpected USFS inputs" });
});
