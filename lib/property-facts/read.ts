import "server-only";
import { philadelphiaRows } from "./adapters/pa/project";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { homes, propertyFactSources } from "../db/schema";
import { clearedJurisdictions, sourceUrl as censusUrl } from "../jurisdictions/model";
import { rawAddressCondition } from "../jurisdictions/resolve-home";
import { propertyFactsEngineCopy as copy } from "../copy/property-facts";
import { floodPeriod, propertyFactsDTOSchema, statePrefixes, type FactKey, type FactRow, type PropertyFact, type PropertyFactSource, type PropertyFactsContext, type PropertyFactsDTO } from "./model";
import { authorizedHome, factsContext, sourceInputKey, validatedSourceFacts, type StoredHome } from "./context";
import { btsCatalog, coverageMatches, DAY, mineProgram, radonManifest, registeredSources, reportCardCatalog, sourceDisabled, wildfireManifest } from "./sources";

type StoredSource = typeof propertyFactSources.$inferSelect;
function followUp(key: FactKey): string {
  if (key.startsWith("parcel.")) return copy.followUps.parcel;
  if (key === "noise.map") return copy.followUps.noise;
  if (key === "radon.zone") return copy.followUps.radon;
  if (key === "water.supply") return copy.followUps.water;
  if (key === "internet.providers" || key === "cell.providers") return copy.followUps.provider;
  if (key === "pa.mine") return copy.followUps.mine;
  if (key.startsWith("pa.")) return copy.followUps.philadelphia;
  return copy.followUps.insurance;
}
function factValue(fact: PropertyFact): string | null {
  if (fact.value === null) return null;
  switch (fact.key) {
    case "nri.buildingLossRate": return copy.nri(fact.value);
    case "wildfire.burnProbability": return copy.wildfire(fact.value);
    case "radon.zone": return copy.radon(fact.value, fact.provenance.area.name);
    case "pa.mine":
      if (!mineProgram) return null;
      return fact.value.mappedUndergroundMining || fact.value.coalPossiblyMined ? copy.mine(mineProgram.coverageCents, mineProgram.annualPremiumCents) : copy.mineEmpty;
    case "flood.sfha": return fact.value ? copy.yes : copy.no;
    case "water.supply": return fact.value.outcome === "likely_public" ? copy.publicWaterSystems(fact.value.systems.map(system => `${system.name} (${system.pwsid})`)) : copy.privateWell;
    case "parcel.area": return copy.areaValue(fact.value.parcelSqft, fact.value.buildingSqft) || null;
    case "parcel.assessment": return copy.assessment(fact.value.valueCents, fact.value.type);
    case "parcel.tax": return copy.tax(fact.value.annualCents, fact.value.year);
    case "pa.opa": return fact.provenance.sourceRecordId;
    case "pa.permits": return fact.value.records[0]?.number ?? copy.philadelphia.emptyPermits;
    case "pa.violations": return fact.value.records[0]?.number ?? copy.philadelphia.emptyViolations;
    case "flood.zone": return fact.value.map(record => record.zone).join("; ");
    case "noise.map": case "parcel.id": case "parcel.yearBuilt": return String(fact.value);
    default: return null;
  }
}
function intendedArea(source: PropertyFactSource, context: PropertyFactsContext): string | undefined {
  if (source.input === "county") return context.countyName ?? (context.countyFips ? `${copy.areas.county} ${context.countyFips}` : undefined);
  if (source.input === "tract") return context.tractGeoid ? `${copy.areas.tract} ${context.tractGeoid}` : undefined;
  if (source.input === "point") return context.point ? copy.areas.point : undefined;
  if (source.input === "national") return copy.areas.national;
  return undefined;
}
function projectRow(source: PropertyFactSource, key: FactKey, stored: StoredSource | undefined, context: PropertyFactsContext, scheduled: boolean, now: number): FactRow {
  const disabled = sourceDisabled(source);
  const current = !disabled && stored?.schemaVersion === source.schemaVersion && stored.inputKey === sourceInputKey(source, context) ? stored : undefined;
  const facts = current ? validatedSourceFacts(source, current.facts) : null;
  const fact = facts?.[key];
  const value = fact ? factValue(fact) : null;
  // Lease expiry authorizes a future worker to reclaim; it is not a terminal
  // result. The client owns the finite 35-second display deadline.
  const pending = current?.status === "pending" && source.id !== "regrid";
  const cooling = !!current?.retryAfter && current.retryAfter.getTime() > now;
  const due = !current || !current.expiresAt || current.expiresAt.getTime() <= now;
  const checking = !disabled && (pending || scheduled && due && !cooling && current?.status !== "disabled" && source.id !== "regrid");
  const failedRefresh = value !== null && (current?.status === "unavailable" || current?.status === "missing");
  // Claims and locally missing adapters do not establish a source check. Mask
  // older writers' synthetic dates too, while keeping real fact provenance.
  const localGap = current?.status === "disabled" || ["disabled", "no_context", "no_dataset"].includes(current?.reason ?? "");
  const row: FactRow = {
    key, label: copy.labels[key], value,
    source: { label: source.publisher, url: fact?.provenance.sourceUrl ?? source.sourceUrl },
    asOf: fact?.provenance.period?.value ?? null,
    checkedAt: fact?.provenance.retrievedAt ?? (localGap ? null : current?.checkedAt?.toISOString() ?? null),
    followUp: followUp(key),
    state: checking ? "checking" : value !== null ? due || failedRefresh ? "stale" : "ready" : current?.status === "unavailable" || current && facts === null ? "unavailable" : "missing",
    area: fact ? fact.provenance.area.name ?? (fact.provenance.area.id ? `${copy.areas[fact.provenance.area.kind]} ${fact.provenance.area.id}` : copy.areas[fact.provenance.area.kind]) : intendedArea(source, context),
  };
  const notes: string[] = [];
  if (failedRefresh) notes.push(copy.notes.previous);
  else if (current?.reason === "no_match") notes.push(copy.notes.noMatch);
  if (key === "internet.providers" || key === "cell.providers") notes.push(copy.notes.noArea);
  if (source.input === "point" && context.point) notes.push(copy.notes.point);
  if (key === "pa.mine" && value !== null && mineProgram && (facts?.["pa.mine"]?.value?.mappedUndergroundMining || facts?.["pa.mine"]?.value?.coalPossiblyMined)) {
    notes.push(copy.rateVerified(mineProgram.verifiedAt));
    if (now > Date.parse(mineProgram.verifiedAt) + 365 * DAY) notes.push(copy.notes.sourceOverdue);
  }
  if (key === "water.supply" && value !== null) notes.push(copy.notes.water);
  if (key === "wildfire.burnProbability" && value !== null) notes.push(copy.notes.wildfire);
  if (key === "wildfire.burnProbability") notes.push(copy.wildfireArtifact(wildfireManifest.modelPeriod, wildfireManifest.artifactPeriod, wildfireManifest.verifiedAt), ...(now > Date.parse(wildfireManifest.verifiedAt) + 90 * DAY ? [copy.notes.sourceOverdue] : []));
  if (key === "nri.buildingLossRate" && value !== null && !failedRefresh) notes.push(copy.notes.nri);
  if (key === "nri.buildingLossRate" && value !== null) notes.push(copy.notes.nriAttribution);
  if (key === "radon.zone") notes.push(copy.radonArtifact(radonManifest.artifactPeriod, radonManifest.verifiedAt), ...(now > Date.parse(radonManifest.verifiedAt) + 365 * DAY ? [copy.notes.sourceOverdue] : []));
  if (notes.length) row.note = notes.join(" ");
  // This reviewed local link is available independently of its disabled adapter.
  if (source.id === "bts.noise") {
    row.value = btsCatalog.label; row.source = { label: btsCatalog.label, url: btsCatalog.url };
    row.asOf = btsCatalog.years; row.checkedAt = btsCatalog.verifiedAt;
    const overdue = now > Date.parse(btsCatalog.verifiedAt) + 365 * DAY;
    row.state = overdue ? "stale" : "ready";
    row.note = [copy.notes.bts, copy.linkVerified(btsCatalog.verifiedAt), overdue ? copy.notes.sourceOverdue : null].filter(Boolean).join(" ");
  }
  return row;
}
function sourceRows(source: PropertyFactSource, stored: StoredSource | undefined, context: PropertyFactsContext, scheduled: boolean, now: number): FactRow[] {
  const rows = source.factKeys.map(key => projectRow(source, key, stored, context, scheduled, now));
  if (sourceDisabled(source) || !stored || stored.inputKey !== sourceInputKey(source, context) || stored.schemaVersion !== source.schemaVersion) return rows;
  const facts = validatedSourceFacts(source, stored.facts);
  const philadelphia = philadelphiaRows(source, facts, rows[0]);
  if (philadelphia) return philadelphia;
  if (source.id !== "fema.flood") return rows;
  const fact = facts?.["flood.zone"];
  if (!fact?.value) return rows;
  const records = fact.value;
  return records.flatMap(record => rows.map(row => {
    const value = row.key === "flood.zone" ? record.zone : record.sfha === null ? null : record.sfha ? copy.yes : copy.no;
    const period = floodPeriod(record);
    return { ...row, label: row.key === "flood.sfha" && records.length > 1 ? copy.floodSfhaLabel(record.zone) : row.label, value, asOf: period, state: value === null && row.state !== "checking" ? "missing" as const : rows[0].state,
      note: [row.note, copy.notes.flood, copy.floodPanel(record.dfirmId, record.panels.map(panel => panel.panelId)), records.length > 1 ? copy.notes.floodOverlap : null, !period ? copy.notes.floodDate : null].filter(Boolean).join(" "),
    };
  }));
}
function schoolRows(home: StoredHome, context: PropertyFactsContext, now: number): FactRow[] {
  const result: FactRow[] = [];
  const schoolSource = { label: copy.censusPublisher, url: censusUrl };
  const base = { source: schoolSource, asOf: context.resolvedAt?.slice(0, 10) ?? null, checkedAt: context.resolvedAt, followUp: copy.followUps.school, note: copy.notes.schools };
  const known = { unified: false, elementary: false, secondary: false };
  for (const kind of ["unified", "elementary", "secondary"] as const) {
    const id = home[`${kind}SchoolDistrictGeoid`], name = home[`${kind}SchoolDistrictName`];
    if (context.state && id && new RegExp(`^${statePrefixes[context.state]}[0-9]{5}$`).test(id) && name?.trim() && name.length <= 200) {
      known[kind] = true;
      result.push({ ...base, key: `school.${kind}`, label: copy.schoolLabels[kind], value: name, state: "ready", area: name });
    }
  }
  if (!known.unified && !known.elementary && !known.secondary) result.push({ ...base, key: "school.district", label: copy.schoolLabels.missing, value: null, state: "missing" });
  else if (!known.unified) for (const kind of ["elementary", "secondary"] as const) if (!known[kind]) result.push({ ...base, key: `school.${kind}`, label: copy.schoolLabels[kind], value: null, state: "missing" });
  const card = context.state ? reportCardCatalog[context.state] : undefined;
  const overdue = card && now > Date.parse(card.verifiedAt) + 365 * DAY;
  result.push({ key: "school.reportCard", label: copy.schoolLabels.reportCard, value: card ? copy.reportCard(card.label) : null, source: card ? { label: card.label, url: card.url } : schoolSource, asOf: null, checkedAt: card?.verifiedAt ?? null, followUp: copy.followUps.reportCard, state: card ? overdue ? "stale" : "ready" : "missing", ...(card ? { area: context.state!, note: [copy.linkVerified(card.verifiedAt), overdue ? copy.notes.sourceOverdue : null].filter(Boolean).join(" ") } : {}) });
  return result;
}
type ReadOptions = { scheduled?: boolean; now?: number; mode?: "render" };
type ReadResult = { ok: true; value: PropertyFactsDTO } | { ok: false; code: string };

function projectHome(home: StoredHome, stored: StoredSource[], options: ReadOptions, now: number): ReadResult {
  const context = factsContext(home, now);
  const sources = registeredSources().filter(source => coverageMatches(source.coverage, context));
  const rows = sources.flatMap(source => sourceRows(source, stored.find(s => s.sourceId === source.id), context, !!options.scheduled, now));
  const groups = [
    { id: "hazards", label: copy.groups.hazards, rows: rows.filter(row => ["flood.zone", "flood.sfha", "nri.buildingLossRate", "wildfire.burnProbability", "radon.zone", "noise.map", "pa.mine"].includes(row.key)) },
    { id: "connections", label: copy.groups.connections, rows: rows.filter(row => ["water.supply", "internet.providers", "cell.providers"].includes(row.key)) },
    { id: "parcel", label: copy.groups.parcel, rows: rows.filter(row => row.key.startsWith("parcel.") || row.key.startsWith("pa.") && row.key !== "pa.mine") },
    { id: "schools", label: copy.groups.schools, rows: schoolRows(home, context, now) },
  ];
  const dto = propertyFactsDTOSchema.safeParse({ groups, checking: groups.some(group => group.rows.some(row => row.state === "checking")) });
  return dto.success ? { ok: true, value: dto.data } : { ok: false, code: "invalid_facts" };
}

export async function readHomeFacts(actor: string | null, searchId: string, homeId: string, options: ReadOptions = {}): Promise<ReadResult> {
  return readSnapshot(actor, searchId, homeId, options, 1);
}

async function readSnapshot(actor: string | null, searchId: string, homeId: string, options: ReadOptions, retries: number): Promise<ReadResult> {
  const access = await authorizedHome(actor, searchId, homeId, options.mode);
  if (!access.ok) return access;
  const now = options.now ?? Date.now();
  const stored = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId));
  // A read never claims or schedules. Recheck access/raw context after its DB read as well.
  const home = access.home;
  const [current] = await getDb().select({ id: homes.id }).from(homes).where(and(
    eq(homes.id, homeId), eq(homes.searchId, searchId),
    sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`, rawAddressCondition(home),
    sql`${homes.jurisdictionAddressKey} is not distinct from ${home.jurisdictionAddressKey}`,
    home.jurisdictionLookup === null ? sql`${homes.jurisdictionLookup} is null` : sql`${homes.jurisdictionLookup} = ${JSON.stringify(home.jurisdictionLookup)}::jsonb`,
    ...(["jurisdictionState", "stateFips", "countyFips", "countyName", "countySubdivisionGeoid", "placeGeoid", "censusTractGeoid", "geocodeLatitude", "geocodeLongitude", "unifiedSchoolDistrictGeoid", "unifiedSchoolDistrictName", "elementarySchoolDistrictGeoid", "elementarySchoolDistrictName", "secondarySchoolDistrictGeoid", "secondarySchoolDistrictName"] as const).map(key => sql`${homes[key]} is not distinct from ${home[key]}`),
    sql`exists (select 1 from memberships where user_id = ${access.actor} and search_id = ${searchId} and removed_at is null and role in ('buyer','partner','family','realtor'))`,
  ));
  if (current) return projectHome(home, stored, options, now);
  // Census may finish, or an older writer may edit the address, between reads.
  // Reload once; a context change is not an authorization failure.
  if (retries > 0) return readSnapshot(actor, searchId, homeId, options, retries - 1);
  const [latest] = await getDb().select().from(homes).where(and(
    eq(homes.id, homeId), eq(homes.searchId, searchId),
    sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id = ${access.actor} and search_id = ${searchId} and removed_at is null and role in ('buyer','partner','family','realtor'))`,
  ));
  // Repeated edits still get national gaps, without any previous context's facts.
  return latest ? projectHome({ ...latest, ...clearedJurisdictions }, [], options, now) : { ok: false, code: "not_found" };
}
