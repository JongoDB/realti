import { z } from "zod";
import { createHash } from "node:crypto";

export const radonInputUrl = "https://www.epa.gov/system/files/other-files/2024-06/radon-zones-202406.json";
export const countyInputUrl = "https://www2.census.gov/geo/docs/reference/codes2020/national_county2020.txt";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
// Re-verifying an unchanged model must refresh stored Checked dates too.
export const radonDatasetVersion = (manifest: { sha256: string; verifiedAt: string }) => sha256(JSON.stringify([manifest.sha256, manifest.verifiedAt]));
export const radonRowsSchema = z.array(z.strictObject({ countyFips: z.string().regex(/^\d{5}$/), zone: z.union([z.literal(1), z.literal(2), z.literal(3)]) })).max(4000).superRefine((rows, ctx) => {
  if (new Set(rows.map(row => row.countyFips)).size !== rows.length) ctx.addIssue({ code: "custom", message: "Duplicate county FIPS" });
});
export const radonDataSchema = z.strictObject({
  schemaVersion: z.literal(1), rows: radonRowsSchema,
  manifest: z.strictObject({
    publisher: z.literal("US Environmental Protection Agency"),
    inputs: z.array(z.strictObject({ url: z.url(), filename: z.string().min(1), sha256: hash })).length(3),
    modelPeriod: z.literal("1993"), artifactPeriod: z.literal("2024-06"), fetchedAt: z.iso.datetime(), verifiedAt: z.iso.datetime(),
    units: z.literal("EPA radon zone (1, 2, 3)"), geographyVersion: z.literal("Census counties 2020; no successor assignment"), outputSchemaVersion: z.literal(1),
    attribution: z.string().min(1), terms: z.string().min(1), toolVersions: z.strictObject({ node: z.string().min(1), preparation: z.literal("realti-radon-1") }),
    sha256: hash, omittedRows: z.number().int().min(0),
  }),
}).superRefine((data, ctx) => {
  if (sha256(JSON.stringify(data.rows)) !== data.manifest.sha256 || Buffer.byteLength(JSON.stringify(data)) > 256 * 1024) ctx.addIssue({ code: "custom", message: "Radon checksum or size mismatch" });
});
