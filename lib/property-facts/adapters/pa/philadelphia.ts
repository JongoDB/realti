import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PropertyFactSource, PropertyFactsContext, Registration, SourceDependencies } from "../../model";

export const cartoUrl = "https://phl.carto.com/api/v2/sql";
const accountSchema = z.string().regex(/^\d{1,20}$/);
const cityDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const normalize = (s: string) => s.trim().toUpperCase().replace(/\s+/g, " ");
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
export const opaFields = "parcel_number,location,unit,zip_code,assessment_date,market_value,market_value_date,taxable_land,taxable_building,total_area,total_livable_area,year_built";
const situsRowSchema = z.object({ parcel_number: accountSchema, location: z.string().max(300), unit: z.string().max(50).nullable(), zip_code: z.string().regex(/^\d{5}(?:-\d{4})?$/) });
export async function cartoRows(sql: string, deps: SourceDependencies, limit: number): Promise<unknown[]> {
  const url = new URL(cartoUrl);
  url.searchParams.set("q", sql);
  const response = await deps.fetchImpl(url);
  return z.object({ rows: z.array(z.unknown()).max(limit), total_rows: z.number().int().nonnegative().optional(), error: z.never().optional() })
    .refine(body => body.total_rows === undefined || body.total_rows === body.rows.length)
    .parse(await response.json()).rows;
}
// All callers use this exact template and validate the returned situs again.
export async function matchOpa(context: PropertyFactsContext, deps: SourceDependencies) {
  const situs = context.situs;
  if (!situs || !situs.zip5 || !/^\d{5}$/.test(situs.zip5)) return { reason: "no_context" as const };
  const line = normalize(situs.line);
  if (!line || line.length > 300 || line.includes("\\") || /[\x00-\x1f\x7f]/.test(line)) return { reason: "no_context" as const };
  const split = /^(.*\S)\s+(?:(?:APT|UNIT)\s+|#\s*)([^\s#]+)$/.exec(line);
  const street = split ? split[1] : line, unit = split ? split[2] : "";
  if (!street || unit.length > 50) return { reason: "no_context" as const };
  const rows = await cartoRows(`SELECT ${opaFields} FROM opa_properties_public WHERE location=${literal(street)} AND zip_code=${literal(situs.zip5)} AND COALESCE(unit,'')=${literal(unit)} LIMIT 2`, deps, 2);
  if (!rows.length) return { reason: "no_match" as const };
  if (rows.length !== 1) return { reason: "ambiguous" as const };
  const row = situsRowSchema.parse(rows[0]);
  if (normalize(row.location) !== street || normalize(row.unit ?? "") !== unit || row.zip_code.slice(0, 5) !== situs.zip5) return { reason: "no_match" as const };
  return { account: row.parcel_number, row: rows[0] as Record<string, unknown> };
}
export async function liAccount(context: PropertyFactsContext, deps: SourceDependencies) {
  const cached = await deps.cachedFacts("pa.opa");
  const account = accountSchema.safeParse(cached?.["pa.opa"]?.provenance.sourceRecordId);
  if (account.success) return { account: account.data, reason: undefined };
  return matchOpa(context, deps);
}
// City timestamps use New York calendar days; date-only values retain their day.
// These are event dates, never retrieval or a status-effective date.
export function eventDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/.test(value) || !z.iso.date().safeParse(value.slice(0, 10)).success) throw new Error("bad_response");
  if (value.length > 10 && !Number.isFinite(Date.parse(value))) throw new Error("bad_response");
  return value.length === 10 ? value : cityDate.format(new Date(value));
}
export const responseDate = z.union([z.string(), z.null()]).transform(eventDate);
export const responseText = z.string().min(1).max(500);
export function philadelphiaSource(registration: Registration["sources"][number], load: (source: PropertyFactSource) => PropertyFactSource["load"]): PropertyFactSource {
  const source: PropertyFactSource = {
    id: registration.id, schemaVersion: 1, datasetVersion: `phl-current-1-${createHash("sha256").update(JSON.stringify(registration)).digest("hex")}`,
    factKeys: registration.factKeys, coverage: registration.coverage, input: "address", enabled: true,
    publisher: registration.id === "pa.opa" ? "Philadelphia OPA" : "Philadelphia L&I", sourceUrl: registration.sourceUrl,
    allowedUrls: [cartoUrl], refreshMs: (registration.id === "pa.opa" ? 7 : 1) * 86400000,
    load: async () => ({ status: "missing", reason: "no_context", facts: {} }),
  };
  source.load = load(source);
  return source;
}
export function provenance(source: PropertyFactSource, account: string, deps: SourceDependencies) {
  return { publisher: source.publisher, sourceUrl: source.sourceUrl, sourceRecordId: account,
    area: { kind: "parcel" as const, id: account, name: null }, period: null,
    datasetVersion: source.datasetVersion, modeled: false, retrievedAt: new Date(deps.now()).toISOString() };
}
