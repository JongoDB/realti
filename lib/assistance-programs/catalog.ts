import "server-only";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { scopeSchema, stateFips } from "../state-rules/model";
import { validateSourceRegistration } from "../state-rules/source-rights";

export const catalogMaxBytes = 262_144;
const plain = (max = 2000) => z.string().trim().min(1).max(max).refine(value => !/<[^>]*>|\{\{|\$\{|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), "Plain reference text required");
const state = z.string().refine(value => Object.hasOwn(stateFips, value), "Unknown USPS state");
const https = z.url().refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.hash && (!url.port || url.port === "443");
}, "Public HTTPS reference required");
const sourceMetadataSchema = z.strictObject({
  rulesSourceId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
  url: https, publisher: plain(200),
  sourcePeriod: plain(200).nullable(), effectiveFrom: z.iso.date().nullable(),
  checkedAt: z.iso.date(), checkDueAt: z.iso.date(),
  health: z.enum(["unknown", "healthy", "overdue", "failed", "blocked"]),
  rights: z.enum(["unknown", "public_government", "permitted_public"]),
  reviewedSnapshotHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  mirrorGroup: plain(200).nullable().optional(),
  maxPdfPages: z.number().int().min(1).max(50).nullable().optional(),
});
function validateSourceMetadata(source: z.infer<typeof sourceMetadataSchema>, ctx: z.RefinementCtx) {
  if (source.checkDueAt <= source.checkedAt) ctx.addIssue({ code: "custom", message: "Review deadline must follow the reference check" });
  try {
    const url = new URL(source.url);
    validateSourceRegistration({ sourceId: source.rulesSourceId, canonicalUrl: source.url,
      publisher: source.publisher, rights: source.rights,
      permissionNotes: "Reference metadata validation only; ingestion permission remains separate.",
      allowedHost: url.hostname, allowedPath: url.pathname, maxPdfPages: source.maxPdfPages ?? null, intervalDays: 30 });
  } catch { ctx.addIssue({ code: "custom", message: "Reference violates RULES source URL policy" }); }
}
export const catalogSourceSchema = sourceMetadataSchema.extend({ locator: plain(500) }).superRefine(validateSourceMetadata);
const sources = z.array(catalogSourceSchema).min(1).max(12);
const program = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), order: z.number().int().min(0).max(1000),
  name: plain(200), agencyLabel: plain(100), kind: z.enum(["mortgage", "assistance", "directory"]),
  scope: scopeSchema, url: https, fallbackUrl: https.nullable(),
  summary: plain(), publicCriteria: z.array(plain()).max(20), sources,
}).superRefine((record, ctx) => {
  if (record.publicCriteria.join("\n").length > 2000) ctx.addIssue({ code: "custom", message: "Public criteria exceed 2000 characters" });
});
const cents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const county = z.strictObject({
  countyFips: z.string().regex(/^\d{5}$/), name: plain(100),
  purchasePriceLimitCents: cents, incomeLimitOneTwoCents: cents, incomeLimitThreePlusCents: cents,
  sourcePeriod: plain(200).nullable(), effectiveFrom: z.iso.date().nullable(), checkedAt: z.iso.date(),
  targetedCounty: z.boolean(), qualifications: z.array(plain()).min(1).max(12), sources,
});
const catalogShape = {
  schemaVersion: z.literal(1), state, release: z.number().int().min(1).max(2_147_483_647),
  records: z.array(program).max(100), countyLimits: z.array(county).max(1000),
};
const expandedCatalogSchema = z.strictObject(catalogShape).superRefine((catalog, ctx) => {
  const ids = new Set<string>(), counties = new Set<string>(), sourceDefinitions = new Map<string, string>();
  for (const record of catalog.records) {
    if (ids.has(record.id) || record.scope.state !== catalog.state) ctx.addIssue({ code: "custom", message: "Program identity or state conflict" });
    ids.add(record.id);
  }
  for (const row of catalog.countyLimits) {
    if (counties.has(row.countyFips) || !row.countyFips.startsWith(stateFips[catalog.state])) ctx.addIssue({ code: "custom", message: "County identity or state conflict" });
    counties.add(row.countyFips);
  }
  for (const source of [...catalog.records, ...catalog.countyLimits].flatMap(item => item.sources)) {
    const { locator: _locator, ...identity } = source;
    void _locator;
    const definition = JSON.stringify(identity), previous = sourceDefinitions.get(source.rulesSourceId);
    if (previous && previous !== definition) ctx.addIssue({ code: "custom", message: "Conflicting source definitions" });
    sourceDefinitions.set(source.rulesSourceId, definition);
  }
});
const sourceReferences = z.array(z.strictObject({ sourceId: catalogSourceSchema.shape.rulesSourceId, locator: plain(500) })).min(1).max(12);
const compactCatalogSchema = z.strictObject({
  ...catalogShape,
  sourceDefinitions: z.array(sourceMetadataSchema.superRefine(validateSourceMetadata)).max(1200),
  records: z.array(z.strictObject({ ...program.shape, sources: sourceReferences })).max(100),
  countyLimits: z.array(z.strictObject({ ...county.shape, sources: sourceReferences })).max(1000),
}).transform((catalog, ctx) => {
  const definitions = new Map<string, z.infer<typeof sourceMetadataSchema>>();
  for (const source of catalog.sourceDefinitions) {
    if (definitions.has(source.rulesSourceId)) ctx.addIssue({ code: "custom", message: "Duplicate source definition" });
    definitions.set(source.rulesSourceId, source);
  }
  const expand = (references: z.infer<typeof sourceReferences>) => references.flatMap(reference => {
    const source = definitions.get(reference.sourceId);
    if (!source) { ctx.addIssue({ code: "custom", message: "Unresolved source reference" }); return []; }
    return [{ ...source, locator: reference.locator }];
  });
  return { schemaVersion: catalog.schemaVersion, state: catalog.state, release: catalog.release,
    records: catalog.records.map(record => ({ ...record, sources: expand(record.sources) })),
    countyLimits: catalog.countyLimits.map(row => ({ ...row, sources: expand(row.sources) })) };
}).pipe(expandedCatalogSchema);
// The file form stores source identities once; the expanded form remains the
// public reader/fixture interface. Both paths retain strict field validation.
export const assistanceCatalogSchema = z.union([expandedCatalogSchema, compactCatalogSchema]);
export type AssistanceCatalog = z.infer<typeof assistanceCatalogSchema>;
export type CatalogSource = z.infer<typeof catalogSourceSchema>;
export type AssistanceGeography = Partial<Record<Exclude<keyof z.infer<typeof scopeSchema>, "state" | "countyFips">, string | null>>;

export function parseAssistanceCatalog(input: unknown, expectedState?: string): AssistanceCatalog {
  const text = typeof input === "string" ? input : JSON.stringify(input);
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > catalogMaxBytes) throw new Error("assistance_catalog_size");
  const catalog = assistanceCatalogSchema.parse(typeof input === "string" ? JSON.parse(input) : input);
  if (expectedState && catalog.state !== expectedState) throw new Error("assistance_catalog_state");
  return catalog;
}

export function loadAssistanceCatalog(state: string | null, options: { strict?: boolean } = {}): AssistanceCatalog | null {
  if (!state || !Object.hasOwn(stateFips, state)) return null;
  try {
    const text = readFileSync(join(process.cwd(), "data", "assistance-programs", `${state}.json`), "utf8");
    return parseAssistanceCatalog(text, state);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (options.strict) throw new Error("assistance_catalog_unavailable");
    return null;
  }
}

export function catalogSources(catalog: AssistanceCatalog): CatalogSource[] {
  const sources = new Map<string, CatalogSource>();
  for (const record of [...catalog.records, ...catalog.countyLimits]) for (const source of record.sources) {
    if (!sources.has(source.rulesSourceId)) sources.set(source.rulesSourceId, source);
  }
  return [...sources.values()];
}

export function geographicProgramRecords(catalog: AssistanceCatalog, state: string | null, countyFips: string | null, geography: AssistanceGeography = {}) {
  const facts = { ...geography, state, countyFips };
  return catalog.records.filter(record => Object.entries(record.scope).every(([key, value]) =>
    facts[key as keyof typeof facts] === value)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function catalogSourceDependencies(catalog: AssistanceCatalog, requestedIds: readonly string[]) {
  const sources = catalogSources(catalog), requested = new Set(requestedIds);
  const groups = new Set(sources.filter(source => requested.has(source.rulesSourceId) && source.mirrorGroup).map(source => source.mirrorGroup));
  return sources.filter(source => requested.has(source.rulesSourceId) || (source.mirrorGroup && groups.has(source.mirrorGroup)));
}

export function loadAssistanceCatalogs(): AssistanceCatalog[] {
  let names: string[];
  try { names = readdirSync(join(process.cwd(), "data", "assistance-programs")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names.filter(name => /^[A-Z]{2}\.json$/.test(name)).sort().flatMap(name => {
    const catalog = loadAssistanceCatalog(name.slice(0, 2));
    return catalog ? [catalog] : [];
  });
}

// The AI boundary needs proof that the complete inventory was readable. A
// public display gap must never become an empty AI exclusion policy.
export function loadAssistanceCatalogsStrict(): AssistanceCatalog[] {
  try {
    const names = readdirSync(join(process.cwd(), "data", "assistance-programs"))
      .filter(name => /^[A-Z]{2}\.json$/.test(name)).sort();
    if (!names.length) throw new Error("assistance_catalog_unavailable");
    return names.map(name => {
      const catalog = loadAssistanceCatalog(name.slice(0, 2), { strict: true });
      if (!catalog) throw new Error("assistance_catalog_unavailable");
      return catalog;
    });
  } catch { throw new Error("assistance_catalog_unavailable"); }
}
