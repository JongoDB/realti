import "server-only";
import { z } from "zod";
import { floodPeriod, type FloodRecord, type PropertyFactSource, type SourceResult } from "../model";
import { SourceFailure } from "../transport";
import { pointQuery, query } from "./arcgis";

export const floodLayer = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28";
export const firmLayer = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/3";
const optionalText = z.string().max(1000).nullable();
const zoneSchema = z.object({ FLD_ZONE: z.string().trim().min(1).max(30), SFHA_TF: optionalText, ZONE_SUBTY: optionalText, DFIRM_ID: optionalText, VERSION_ID: optionalText, SOURCE_CIT: optionalText });
const panelSchema = z.object({ DFIRM_ID: z.string().min(1).max(30), FIRM_PAN: z.string().min(1).max(30), EFF_DATE: z.unknown() });
function date(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.getUTCFullYear() >= 1900 && parsed.getUTCFullYear() <= 3000 ? parsed.toISOString().slice(0, 10) : null;
}
export const loadFlood: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  const zones = await query(`${floodLayer}/query`, pointQuery(context, "FLD_ZONE,SFHA_TF,ZONE_SUBTY,DFIRM_ID,VERSION_ID,SOURCE_CIT"), deps);
  if (!zones.length) return { status: "missing", reason: "no_match", facts: {} };
  const parsed = z.array(zoneSchema).safeParse(zones);
  if (!parsed.success) throw new SourceFailure("bad_response");
  // Sequential requests remain inside the engine's one source deadline/byte budget.
  // Panel failure must not erase a valid zone.
  let panels: Record<string, unknown>[] = [];
  let panelFailure: SourceFailure | null = null;
  try {
    const response = await query(`${firmLayer}/query`, pointQuery(context, "DFIRM_ID,FIRM_PAN,EFF_DATE"), deps);
    const parsed = z.array(panelSchema).safeParse(response);
    if (!parsed.success) throw new SourceFailure("bad_response");
    panels = parsed.data;
  }
  catch (error) { panelFailure = error instanceof SourceFailure ? error : new SourceFailure("bad_response"); }
  const records = new Map<string, FloodRecord>();
  for (const zone of parsed.data) {
    const dfirmId = zone.DFIRM_ID?.trim() || null;
    const matching = new Map<string, FloodRecord["panels"][number]>();
    let invalid = false;
    for (const raw of panels) {
      // An unrelated panel cannot date this zone or make it ambiguous.
      if (!dfirmId || raw.DFIRM_ID !== dfirmId) continue;
      const panel = panelSchema.safeParse(raw);
      if (!panel.success) { invalid = true; continue; }
      const item = { panelId: panel.data.FIRM_PAN, effectiveDate: date(panel.data.EFF_DATE) };
      matching.set(JSON.stringify(item), item);
    }
    const sfha = zone.SFHA_TF === "T" ? true : zone.SFHA_TF === "F" ? false : null;
    const record: FloodRecord = { dfirmId, zone: zone.FLD_ZONE, sfha, subtype: zone.ZONE_SUBTY, versionId: zone.VERSION_ID, sourceCitation: zone.SOURCE_CIT, panels: invalid ? [] : [...matching.values()].sort((a, b) => a.panelId.localeCompare(b.panelId) || String(a.effectiveDate).localeCompare(String(b.effectiveDate))) };
    const key = JSON.stringify([dfirmId, record.zone, sfha]);
    if (!records.has(key)) records.set(key, record);
  }
  const values = [...records.values()].sort((a, b) => JSON.stringify([a.dfirmId, a.zone, a.sfha]).localeCompare(JSON.stringify([b.dfirmId, b.zone, b.sfha])));
  const periods = values.map(floodPeriod);
  const period = periods.every(p => p !== null && p === periods[0]) ? { value: periods[0]!, precision: "day" as const } : null;
  const provenance = { publisher: "FEMA National Flood Hazard Layer", sourceUrl: floodLayer, sourceRecordId: values.length === 1 ? values[0].dfirmId : null, area: { kind: "point" as const, id: null, name: null }, period, datasetVersion: "nfhl-firm-1", modeled: false, retrievedAt: new Date(deps.now()).toISOString() };
  const partial = panelFailure || periods.some(p => p === null) || values.some(v => v.sfha === null);
  return { status: partial ? "partial" : "ready", ...(partial ? {
    reason: panelFailure?.reason ?? "ambiguous",
    ...(panelFailure?.retryAfter ? { retryAfter: new Date(panelFailure.retryAfter).toISOString() } : {}),
  } : {}), facts: {
    "flood.zone": { key: "flood.zone", value: values, provenance },
    "flood.sfha": { key: "flood.sfha", value: values.length === 1 ? values[0].sfha : null, provenance },
  } };
};
