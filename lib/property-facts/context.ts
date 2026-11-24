import "server-only";
import { createHash } from "node:crypto";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { requireMember, requireRenderMember } from "../authz";
import { getDb } from "../db/client";
import { homes } from "../db/schema";
import { addressKey } from "../jurisdictions/model";
import { rawAddressCondition } from "../jurisdictions/resolve-home";
import { factsSchema, statePrefixes, type PropertyFactSource, type PropertyFactsContext, type PropertyFacts } from "./model";
import { MAX_FACT_BYTES } from "./sources";

export type StoredHome = typeof homes.$inferSelect;
export const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function authorizedHome(actor: string | null, searchId: string, homeId: string, mode?: "render") {
  const access = await (mode === "render" ? requireRenderMember : requireMember)(actor, searchId);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false as const, code: "not_found" };
  const [home] = await getDb().select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
  return home ? { ok: true as const, actor: access.userId, home } : { ok: false as const, code: "not_found" };
}
export function factsContext(home: StoredHome, now: number): PropertyFactsContext {
  const key = addressKey(home);
  const lookup = home.jurisdictionLookup;
  const pending = lookup?.status === "pending" && !!lookup.leaseUntil && Date.parse(lookup.leaseUntil) > now;
  const current = home.jurisdictionAddressKey === key && !pending && (lookup?.status === "resolved" || lookup?.status === "partial");
  const state = current && home.jurisdictionState && statePrefixes[home.jurisdictionState] === home.stateFips ? home.jurisdictionState : null;
  const validId = (value: string | null, length: number) => state && value && new RegExp(`^${statePrefixes[state]}[0-9]{${length - 2}}$`).test(value) ? value : null;
  const countyFips = validId(home.countyFips, 5);
  const tract = validId(home.censusTractGeoid, 11);
  const latitude = home.geocodeLatitude, longitude = home.geocodeLongitude;
  const point = current && latitude !== null && longitude !== null && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
  return {
    situs: home.addressLine?.trim() ? { line: home.addressLine, zip5: /^\d{5}(?:-\d{4})?$/.test(home.zip?.trim() ?? "") ? home.zip!.trim().slice(0, 5) : null } : null,
    addressKey: key, censusAddressKey: home.jurisdictionAddressKey, state, stateFips: state ? home.stateFips : null,
    point, countyFips, countyName: countyFips ? home.countyName : null,
    tractGeoid: tract && (!countyFips || tract.startsWith(countyFips)) ? tract : null,
    placeGeoid: validId(home.placeGeoid, 7), subdivisionGeoid: validId(home.countySubdivisionGeoid, 10),
    resolvedAt: current ? lookup?.resolvedAt ?? null : null,
    benchmark: current ? JSON.stringify(lookup?.returnedBenchmark) : null,
    vintage: current ? JSON.stringify(lookup?.returnedVintage) : null,
    censusPending: !!pending,
  };
}
export function sourceInputKey(source: PropertyFactSource, context: PropertyFactsContext): string {
  const geographic = source.input === "point" ? context.point : source.input === "tract" ? context.tractGeoid : source.input === "county" ? context.countyFips : null;
  const coverage = source.coverage ? [context.state, source.coverage.countyFips ? context.countyFips : null, source.coverage.placeGeoids ? context.placeGeoid : null] : null;
  return createHash("sha256").update(JSON.stringify([source.id, source.schemaVersion, source.datasetVersion, source.factKeys, source.coverage, context.addressKey, context.censusAddressKey, geographic, coverage, source.input === "national" || source.input === "address" ? null : [context.benchmark, context.vintage]])).digest("hex");
}
export function hasSourceContext(source: PropertyFactSource, context: PropertyFactsContext): boolean {
  return source.input === "point" ? !!context.point : source.input === "tract" ? !!context.tractGeoid : source.input === "county" ? !!context.countyFips : true;
}
// Atomic membership/home/address/context fence, reused on both claim and commit.
// Relevant geography only: an unrelated tract correction cannot invalidate county facts.
export function homeFence(actor: string, home: StoredHome, source: PropertyFactSource): SQL {
  const conditions: SQL[] = [eq(homes.id, home.id), eq(homes.searchId, home.searchId), rawAddressCondition(home),
    sql`${homes.jurisdictionAddressKey} is not distinct from ${home.jurisdictionAddressKey}`,
    sql`exists (select 1 from searches where id = ${home.searchId} and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id = ${actor} and search_id = ${home.searchId} and removed_at is null and role in ('buyer','partner','family','realtor'))`,
  ];
  if (source.input === "point") conditions.push(sql`${homes.geocodeLatitude} is not distinct from ${home.geocodeLatitude}`, sql`${homes.geocodeLongitude} is not distinct from ${home.geocodeLongitude}`);
  if (source.input === "county" || source.coverage?.countyFips) conditions.push(sql`${homes.countyFips} is not distinct from ${home.countyFips}`);
  if (source.input === "tract") conditions.push(sql`${homes.censusTractGeoid} is not distinct from ${home.censusTractGeoid}`);
  if (source.coverage?.placeGeoids) conditions.push(sql`${homes.placeGeoid} is not distinct from ${home.placeGeoid}`);
  if (source.input !== "national" && source.input !== "address" || source.coverage) conditions.push(sql`${homes.jurisdictionState} is not distinct from ${home.jurisdictionState}`, sql`${homes.stateFips} is not distinct from ${home.stateFips}`);
  if (source.input !== "national" && source.input !== "address") conditions.push(
    sql`coalesce(${homes.jurisdictionLookup}->'returnedBenchmark', 'null'::jsonb) = ${JSON.stringify(home.jurisdictionLookup?.returnedBenchmark ?? null)}::jsonb`,
    sql`coalesce(${homes.jurisdictionLookup}->'returnedVintage', 'null'::jsonb) = ${JSON.stringify(home.jurisdictionLookup?.returnedVintage ?? null)}::jsonb`,
    sql`${homes.jurisdictionLookup}->>'status' is not distinct from ${home.jurisdictionLookup?.status ?? null}`,
    sql`${homes.jurisdictionLookup}->>'resolvedAt' is not distinct from ${home.jurisdictionLookup?.resolvedAt ?? null}`,
  );
  return sql`exists (select 1 from homes where ${and(...conditions)})`;
}
export function validatedSourceFacts(source: PropertyFactSource, raw: unknown): PropertyFacts | null {
  if (Buffer.byteLength(JSON.stringify(raw) ?? "") > MAX_FACT_BYTES - 2048) return null;
  const result = factsSchema.safeParse(raw);
  if (!result.success) return null;
  const allowedUrls = new Set([source.sourceUrl, ...source.allowedUrls.map(url => url.replace(/\/query$/, ""))]);
  for (const [key, fact] of Object.entries(result.data)) {
    if (!source.factKeys.includes(key as keyof PropertyFacts) || !fact || !allowedUrls.has(fact.provenance.sourceUrl) || fact.provenance.datasetVersion !== source.datasetVersion) return null;
  }
  return result.data;
}
