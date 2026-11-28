import { z } from "zod";

// Shared types and positive data schemas: no database, filesystem or server-only import.
export type FactRow = {
  key: string; label: string; value: string | null; source: { label: string; url: string };
  asOf: string | null; checkedAt: string | null; followUp: string;
  state: "missing" | "checking" | "ready" | "unavailable" | "stale"; note?: string; area?: string;
};
export type PropertyFactsDTO = { groups: { id: string; label: string; rows: FactRow[] }[]; checking: boolean };
export const sourceIds = ["fema.flood", "fema.nri", "usfs.wildfire", "epa.radon", "bts.noise", "epa.water", "fcc.fixed", "fcc.mobile", "regrid", "pa.mine", "pa.opa", "pa.permits", "pa.violations"] as const;
export type SourceId = typeof sourceIds[number];
export const factKeys = ["flood.zone", "flood.sfha", "nri.buildingLossRate", "wildfire.burnProbability", "radon.zone", "noise.map", "water.supply", "internet.providers", "cell.providers", "parcel.id", "parcel.area", "parcel.yearBuilt", "parcel.assessment", "parcel.tax", "pa.mine", "pa.opa", "pa.permits", "pa.violations"] as const;
export type FactKey = typeof factKeys[number];
export const sourceFactKeys: Record<SourceId, readonly FactKey[]> = {
  "fema.flood": ["flood.zone", "flood.sfha"], "fema.nri": ["nri.buildingLossRate"], "usfs.wildfire": ["wildfire.burnProbability"], "epa.radon": ["radon.zone"], "bts.noise": ["noise.map"], "epa.water": ["water.supply"], "fcc.fixed": ["internet.providers"], "fcc.mobile": ["cell.providers"], regrid: ["parcel.id", "parcel.area", "parcel.yearBuilt", "parcel.assessment", "parcel.tax"], "pa.mine": ["pa.mine"], "pa.opa": ["pa.opa"], "pa.permits": ["pa.permits"], "pa.violations": ["pa.violations"],
};
export const statePrefixes: Readonly<Record<string, string>> = Object.fromEntries("AL:01 AK:02 AZ:04 AR:05 CA:06 CO:08 CT:09 DE:10 DC:11 FL:12 GA:13 HI:15 ID:16 IL:17 IN:18 IA:19 KS:20 KY:21 LA:22 ME:23 MD:24 MA:25 MI:26 MN:27 MS:28 MO:29 MT:30 NE:31 NV:32 NH:33 NJ:34 NM:35 NY:36 NC:37 ND:38 OH:39 OK:40 OR:41 PA:42 RI:44 SC:45 SD:46 TN:47 TX:48 UT:49 VT:50 VA:51 WA:53 WV:54 WI:55 WY:56".split(" ").map(pair => pair.split(":")));
const stateSchema = z.string().refine(value => Object.hasOwn(statePrefixes, value));
const text = z.string().min(1).max(1000);
export const publicUrlSchema = z.url().max(2000).refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
}, "Fixed public HTTPS URL required");
export const periodSchema = z.strictObject({ value: text, precision: z.enum(["year", "month", "day", "release"]) }).superRefine((p, ctx) => {
  const valid = p.precision === "release" || (p.precision === "year" ? /^\d{4}$/.test(p.value) : p.precision === "month" ? /^\d{4}-(0[1-9]|1[0-2])$/.test(p.value) : z.iso.date().safeParse(p.value).success);
  if (!valid) ctx.addIssue({ code: "custom", message: "Period precision mismatch" });
});
export const provenanceSchema = z.strictObject({
  publisher: text, sourceUrl: publicUrlSchema, sourceRecordId: text.nullable(),
  area: z.strictObject({ kind: z.enum(["point", "tract", "county", "state", "hex8", "hex9", "parcel", "national"]), id: text.nullable(), name: text.nullable() }),
  period: periodSchema.nullable(), datasetVersion: text, modeled: z.boolean(), retrievedAt: z.iso.datetime(),
}).superRefine((p, ctx) => {
  if (p.area.kind === "point" && p.area.id !== null) ctx.addIssue({ code: "custom", message: "Point coordinates must remain internal" });
});
// Reject punctuation/case variants before parsing and bound hostile recursion.
export function hasForbiddenKeys(value: unknown): boolean {
  let count = 0;
  const walk = (node: unknown, depth: number): boolean => {
    if (++count > 10000 || depth > 30) return true;
    if (!node || typeof node !== "object") return false;
    for (const [key, child] of Object.entries(node)) {
      const k = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (/^(owner|mail|renter|tenant|applicant|contractor|sovi|resl)/.test(k) || /vra/.test(k) || new Set(["demographics", "population", "populationservedcount", "race", "ethnicity", "income", "medianincome", "agedistribution", "religion", "disability", "crime", "crimerate", "crimescore", "safetyscore", "neighborhoodscore", "schoolrating", "schoolrank", "testscores", "greatschools", "riskscore", "riskratng", "riskrating", "riskvalue", "femanririskrating", "ealvalpe", "ealvalt", "ealvalb", "rpsmean", "opaowner", "ownfrst", "ownlast", "previousowner", "careof", "homesteadexemption", "vacancy"]).has(k)) return true;
      if (walk(child, depth + 1)) return true;
    }
    return false;
  };
  return walk(value, 0);
}
const privacy = z.unknown().superRefine((value, ctx) => { if (hasForbiddenKeys(value)) ctx.addIssue({ code: "custom", message: "Disallowed property fact fields" }); });
const nonnegative = z.number().finite().min(0);
const cents = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const recordText = z.string().min(1).max(500);
const recordDate = z.iso.date().nullable();
export const opaValueSchema = z.strictObject({
  assessmentDate: recordDate, marketValueCents: cents.nullable(), marketValueDate: recordDate,
  taxableLandCents: cents.nullable(), taxableBuildingCents: cents.nullable(),
  parcelSqft: nonnegative.nullable(), buildingSqft: nonnegative.nullable(),
  yearBuilt: z.number().int().min(1000).max(3000).nullable(),
});
export const permitSchema = z.strictObject({
  number: recordText, type: recordText.nullable(), issuedDate: recordDate,
  status: recordText.nullable(), completedDate: recordDate,
});
export const violationSchema = z.strictObject({
  caseNumber: recordText, number: recordText, code: recordText.nullable(), title: recordText.nullable(),
  date: recordDate, status: recordText.nullable(), resolutionDate: recordDate,
  caseCreatedDate: recordDate, caseStatus: recordText.nullable(),
});
const makeFact = <K extends FactKey, V extends z.ZodType>(key: K, value: V) => z.strictObject({ key: z.literal(key), value: value.nullable(), provenance: provenanceSchema });
export const floodRecordSchema = z.strictObject({
  dfirmId: z.string().min(1).max(30).nullable(), zone: z.string().min(1).max(30), sfha: z.boolean().nullable(),
  subtype: text.nullable(), versionId: text.nullable(), sourceCitation: text.nullable(),
  panels: z.array(z.strictObject({ panelId: z.string().min(1).max(30), effectiveDate: z.iso.date().nullable() })).max(100),
});
export type FloodRecord = z.infer<typeof floodRecordSchema>;
// EPA CWS systems behind "Likely public water"; a well has none (docs/specs/property-facts.md).
export const waterSystemSchema = z.strictObject({
  pwsid: z.string().regex(/^[A-Z0-9]{3,15}$/), name: recordText, providerType: recordText.nullable(),
  modelMethod: recordText.nullable(), createdDate: recordDate,
});
export const waterSupplySchema = z.strictObject({
  outcome: z.enum(["likely_public", "likely_private_well"]), systems: z.array(waterSystemSchema).max(20),
}).refine(value => (value.outcome === "likely_public") === (value.systems.length > 0), "systems");
export type WaterSupply = z.infer<typeof waterSupplySchema>;
export function floodPeriod(record: FloodRecord): string | null {
  const dates = new Set(record.panels.map(panel => panel.effectiveDate));
  return dates.size === 1 ? [...dates][0] : null;
}
const values = {
  "flood.zone": makeFact("flood.zone", z.array(floodRecordSchema).min(1).max(100)),
  "flood.sfha": makeFact("flood.sfha", z.boolean()),
  "nri.buildingLossRate": makeFact("nri.buildingLossRate", nonnegative.max(1)),
  "wildfire.burnProbability": makeFact("wildfire.burnProbability", nonnegative.max(1)),
  "radon.zone": makeFact("radon.zone", z.union([z.literal(1), z.literal(2), z.literal(3)])),
  "noise.map": makeFact("noise.map", text),
  "water.supply": makeFact("water.supply", waterSupplySchema),
  // Provider structured schemas arrive with their adapters. No untyped payload today.
  "internet.providers": makeFact("internet.providers", z.never()),
  "cell.providers": makeFact("cell.providers", z.never()),
  "parcel.id": makeFact("parcel.id", text),
  "parcel.area": makeFact("parcel.area", z.strictObject({ parcelSqft: nonnegative.nullable(), buildingSqft: nonnegative.nullable() })),
  "parcel.yearBuilt": makeFact("parcel.yearBuilt", z.number().int().min(1000).max(3000)),
  "parcel.assessment": makeFact("parcel.assessment", z.strictObject({ valueCents: nonnegative.int(), type: text })),
  "parcel.tax": makeFact("parcel.tax", z.strictObject({ annualCents: nonnegative.int(), year: z.number().int().min(1900).max(3000) })),
  "pa.mine": makeFact("pa.mine", z.strictObject({ mappedUndergroundMining: z.boolean(), coalPossiblyMined: z.boolean() })),
  "pa.opa": makeFact("pa.opa", opaValueSchema),
  "pa.permits": makeFact("pa.permits", z.strictObject({ records: z.array(permitSchema).max(20), more: z.boolean() })),
  "pa.violations": makeFact("pa.violations", z.strictObject({ records: z.array(violationSchema).max(20), more: z.boolean() })),
};
const positiveFacts = z.strictObject(values).partial();
export const factsSchema = privacy.pipe(positiveFacts);
export type PropertyFacts = z.infer<typeof factsSchema>;
export type PropertyFact = NonNullable<PropertyFacts[FactKey]>;
export const reasons = ["no_context", "no_match", "ambiguous", "disabled", "no_dataset", "timeout", "rate_limit", "bad_response", "source_error"] as const;
export type MissingReason = typeof reasons[number];
export const sourceResultSchema = privacy.pipe(z.strictObject({ status: z.enum(["ready", "partial", "missing", "unavailable", "disabled"]), facts: factsSchema, reason: z.enum(reasons).optional(), retryAfter: z.iso.datetime().optional() }));
export type SourceResult = z.infer<typeof sourceResultSchema>;
export const coverageSchema = z.strictObject({ state: stateSchema, countyFips: z.array(z.string().regex(/^\d{5}$/)).min(1).optional(), placeGeoids: z.array(z.string().regex(/^\d{7}$/)).min(1).optional() }).superRefine((c, ctx) => {
  for (const id of [...c.countyFips ?? [], ...c.placeGeoids ?? []]) if (!id.startsWith(statePrefixes[c.state])) ctx.addIssue({ code: "custom", message: "Coverage has wrong state prefix" });
});
const optionalIds = ["pa.mine", "pa.opa", "pa.permits", "pa.violations"] as const;
export const registrationSourceSchema = z.strictObject({ id: z.enum(optionalIds), adapterId: z.enum(optionalIds), factKeys: z.array(z.enum(factKeys)).min(1), coverage: coverageSchema, sourceUrl: publicUrlSchema, verifiedAt: z.iso.date(), program: z.strictObject({ coverageCents: nonnegative.int(), annualPremiumCents: nonnegative.int(), rateSourceUrl: publicUrlSchema, verifiedAt: z.iso.date() }).optional() }).superRefine((s, ctx) => {
  if (s.id !== s.adapterId || JSON.stringify(s.factKeys) !== JSON.stringify(sourceFactKeys[s.id])) ctx.addIssue({ code: "custom", message: "Source, adapter and facts must match" });
  if (s.coverage.state !== "PA" || (s.id !== "pa.mine" && (!s.coverage.countyFips || s.coverage.countyFips.some(id => id !== "42101")))) ctx.addIssue({ code: "custom", message: "Adapter outside approved coverage" });
  if (s.id === "pa.mine" && !s.program) ctx.addIssue({ code: "custom", message: "Mine source requires insurance program data" });
  if (s.program && s.id !== "pa.mine") ctx.addIssue({ code: "custom", message: "Insurance program only belongs to pa.mine" });
});
export const registrationSchema = privacy.pipe(z.strictObject({ schemaVersion: z.literal(1), state: z.literal("PA"), sources: z.array(registrationSourceSchema).max(50) }).superRefine((r, ctx) => {
  if (new Set(r.sources.map(s => s.id)).size !== r.sources.length || r.sources.some(s => s.coverage.state !== r.state)) ctx.addIssue({ code: "custom", message: "Duplicate or wrong-state sources" });
}));
export type Registration = z.infer<typeof registrationSchema>;
export type PropertyFactsContext = {
  situs: { line: string; zip5: string | null } | null;
  addressKey: string; censusAddressKey: string | null; state: string | null; stateFips: string | null;
  point: { latitude: number; longitude: number } | null; countyFips: string | null; countyName: string | null;
  tractGeoid: string | null; placeGeoid: string | null; subdivisionGeoid: string | null;
  resolvedAt: string | null; benchmark: string | null; vintage: string | null; censusPending: boolean;
};
export type SourceDependencies = { now: () => number; deadline: number; fetchImpl: typeof fetch; datasets: (sourceId: string) => Promise<unknown>; cachedFacts: (sourceId: SourceId) => Promise<PropertyFacts | null> };
export type PropertyFactSource = {
  id: SourceId; schemaVersion: number; datasetVersion: string; factKeys: readonly FactKey[];
  coverage: z.infer<typeof coverageSchema> | null; input: "point" | "tract" | "county" | "address" | "national";
  enabled: boolean; publisher: string; sourceUrl: string; allowedUrls: readonly string[];
  refreshMs: number; load: (context: PropertyFactsContext, deps: SourceDependencies) => Promise<SourceResult>;
};

// Prepared FCC areas are a separate positive boundary, even before RLT-51's importer.
const providerIdSchema = z.string().regex(/^\d{1,20}$/);
const speedPairSchema = z.strictObject({ download: nonnegative.max(10000000), upload: nonnegative.max(10000000) });
const fixedOfferSchema = z.strictObject({ providerId: providerIdSchema, brandName: text, technology: z.number().int().min(0).max(999), speedPairsMbps: z.array(speedPairSchema).min(1).max(100) });
const mobileOfferSchema = z.strictObject({ providerId: providerIdSchema, providerName: text, brandName: text, technology: z.union([z.literal(300), z.literal(400), z.literal(500)]), speedTier: z.enum(["7/1", "35/3"]).nullable(), minDownloadMbps: nonnegative.max(10000000), minUploadMbps: nonnegative.max(10000000), environment: z.union([z.literal(0), z.literal(1)]) }).superRefine((offer, ctx) => {
  if (offer.technology === 500 ? !(offer.speedTier === "7/1" && offer.minDownloadMbps === 7 && offer.minUploadMbps === 1 || offer.speedTier === "35/3" && offer.minDownloadMbps === 35 && offer.minUploadMbps === 3) : offer.speedTier !== null) ctx.addIssue({ code: "custom", message: "Technology and modeled tier mismatch" });
});
const boundedArea = z.unknown().superRefine((raw, ctx) => { if (new TextEncoder().encode(JSON.stringify(raw) ?? "").byteLength > 32768) ctx.addIssue({ code: "custom", message: "Area exceeds 32 KiB" }); });
export const areaPayloadSchema = privacy.pipe(boundedArea).pipe(z.union([
  z.strictObject({ fixed: z.array(fixedOfferSchema).max(200) }),
  z.strictObject({ mobile: z.array(mobileOfferSchema).max(200) }),
]));
const areaFileSchema = z.strictObject({ fileId: providerIdSchema, fileName: text, fileType: z.union([z.literal("csv"), z.literal(2)]), stateFips: z.string().refine(id => Object.values(statePrefixes).includes(id)), providerId: providerIdSchema.nullable(), providerName: text.nullable(), technology: z.number().int().min(0).max(999).nullable(), speedTier: z.enum(["7/1", "35/3"]).nullable() });
export const areaManifestSchema = privacy.pipe(boundedArea).pipe(z.strictObject({
  schemaVersion: z.literal(1), sourceId: z.enum(["fcc.fixed.hex8", "fcc.mobile.hex9"]), areaKey: z.string().regex(/^8[89][0-9a-f]{13}$/), resolution: z.union([z.literal(8), z.literal(9)]),
  filingDate: z.iso.date(), revision: z.iso.date(), datasetVersion: text, sourceUrl: z.literal("https://broadbandmap.fcc.gov/"), retrievedAt: z.iso.datetime(), complete: z.literal(true), files: z.array(areaFileSchema).min(1).max(500),
}).superRefine((manifest, ctx) => {
  const fixed = manifest.sourceId === "fcc.fixed.hex8";
  if (manifest.resolution !== (fixed ? 8 : 9) || !manifest.areaKey.startsWith(fixed ? "88" : "89")) ctx.addIssue({ code: "custom", message: "Source/cell resolution mismatch" });
  if (manifest.files.some(file => fixed ? file.fileType !== "csv" : file.fileType !== 2 || !file.providerId || !file.providerName || ![300, 400, 500].includes(file.technology ?? 0) || (file.technology === 500 ? file.speedTier === null : file.speedTier !== null))) ctx.addIssue({ code: "custom", message: "Invalid provider file manifest" });
}));
export const areaDataSchema = privacy.pipe(boundedArea).pipe(z.strictObject({ payload: areaPayloadSchema, manifest: areaManifestSchema }).superRefine((area, ctx) => {
  if ((area.manifest.sourceId === "fcc.fixed.hex8") !== ("fixed" in area.payload)) ctx.addIssue({ code: "custom", message: "Payload/source mismatch" });
}));
export type AreaPayload = z.infer<typeof areaPayloadSchema>;
export type AreaManifest = z.infer<typeof areaManifestSchema>;

export const factRowSchema = z.strictObject({
  key: z.enum([...factKeys, "school.unified", "school.elementary", "school.secondary", "school.district", "school.reportCard"]),
  label: text, value: z.string().max(5000).nullable(), source: z.strictObject({ label: text, url: publicUrlSchema }),
  asOf: text.nullable(), checkedAt: z.union([z.iso.datetime(), z.iso.date()]).nullable(), followUp: text,
  state: z.enum(["missing", "checking", "ready", "unavailable", "stale"]), note: z.string().max(5000).optional(), area: text.optional(),
});
export const propertyFactsDTOSchema = privacy.pipe(z.strictObject({
  // NFHL allows 100 records, each projected as a zone and an SFHA row.
  groups: z.array(z.strictObject({ id: z.enum(["hazards", "connections", "parcel", "schools"]), label: text, rows: z.array(factRowSchema).max(256) }).refine(group => group.id === "hazards" || group.rows.length <= 100)).max(4), checking: z.boolean(),
}));
