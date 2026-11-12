import "server-only";
import { z } from "zod";
import { floodPeriod, type FloodRecord, type PropertyFactSource, type SourceResult } from "../model";
import { SourceFailure } from "../transport";
import { pointQuery, query } from "./arcgis";

export const floodLayer = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28";
export const firmLayer = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/3";
const optionalText = z.string().max(1000).nullable();
const blankToNull = optionalText.transform(value => value?.trim() ? value : null);
const zoneSchema = z.object({ FLD_ZONE: z.string().trim().min(1).max(30), SFHA_TF: optionalText, ZONE_SUBTY: blankToNull, DFIRM_ID: blankToNull, VERSION_ID: blankToNull, SOURCE_CIT: blankToNull });
const panelSchema = z.object({ DFIRM_ID: z.string().min(1).max(30), FIRM_PAN: z.string().min(1).max(30), EFF_DATE: z.unknown() });
function date(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.getUTCFullYear() >= 1900 && parsed.getUTCFullYear() <= 3000 ? parsed.toISOString().slice(0, 10) : null;
}
export const loadFlood: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  const zoneRequest = query(`${floodLayer}/query`, pointQuery(context, "FLD_ZONE,SFHA_TF,ZONE_SUBTY,DFIRM_ID,VERSION_ID,SOURCE_CIT"), deps);
  const panelRequest = query(`${firmLayer}/query`, pointQuery(context, "DFIRM_ID,FIRM_PAN,EFF_DATE"), deps);
  let panelTimer: ReturnType<typeof setTimeout> | undefined;
  // Reserve the last 200 ms of the engine's actual budget to return valid zones.
  // The engine's existing finally-abort closes any unfinished panel request.
  const boundedPanel = Promise.race([panelRequest, new Promise<never>((_, reject) => {
    panelTimer = setTimeout(() => reject(new SourceFailure("timeout")), Math.max(0, deps.deadline - deps.now() - 200));
  })]).finally(() => { if (panelTimer) clearTimeout(panelTimer); });
  const [zoneResult, panelResult] = await Promise.allSettled([zoneRequest, boundedPanel]);
  if (zoneResult.status === "rejected") throw zoneResult.reason;
  const zones = zoneResult.value;
  if (!zones.length) return { status: "missing", reason: "no_match", facts: {} };
  const parsed = z.array(zoneSchema).safeParse(zones);
  if (!parsed.success) throw new SourceFailure("bad_response");
  // Both requests share the engine's concurrency cap, source deadline and byte budget.
  let panels: z.infer<typeof panelSchema>[] = [];
  let panelFailure: SourceFailure | null = null;
  try {
    if (panelResult.status === "rejected") throw panelResult.reason;
    const parsed = z.array(panelSchema).safeParse(panelResult.value);
    if (!parsed.success) throw new SourceFailure("bad_response");
    panels = parsed.data;
  }
  catch (error) { panelFailure = error instanceof SourceFailure ? error : new SourceFailure("bad_response"); }
  const records = new Map<string, FloodRecord>();
  // Sort before choosing duplicate metadata; provider feature order has no meaning.
  for (const zone of [...parsed.data].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))) {
    const dfirmId = zone.DFIRM_ID || null;
    const matching = new Map<string, FloodRecord["panels"][number]>();
    for (const panel of panels) {
      // An unrelated panel cannot date this zone or make it ambiguous.
      if (!dfirmId || panel.DFIRM_ID !== dfirmId) continue;
      const item = { panelId: panel.FIRM_PAN, effectiveDate: date(panel.EFF_DATE) };
      matching.set(JSON.stringify(item), item);
    }
    const sfha = zone.SFHA_TF === "T" ? true : zone.SFHA_TF === "F" ? false : null;
    const record: FloodRecord = { dfirmId, zone: zone.FLD_ZONE, sfha, subtype: zone.ZONE_SUBTY, versionId: zone.VERSION_ID, sourceCitation: zone.SOURCE_CIT, panels: [...matching.values()].sort((a, b) => a.panelId.localeCompare(b.panelId) || String(a.effectiveDate).localeCompare(String(b.effectiveDate))) };
    const key = JSON.stringify([dfirmId, record.zone, sfha]);
    if (!records.has(key)) records.set(key, record);
  }
  const values = [...records.values()].sort((a, b) => JSON.stringify([a.dfirmId, a.zone, a.sfha]).localeCompare(JSON.stringify([b.dfirmId, b.zone, b.sfha])));
  const periods = values.map(floodPeriod);
  const period = periods.every(p => p !== null && p === periods[0]) ? { value: periods[0]!, precision: "day" as const } : null;
  const provenance = { publisher: "FEMA National Flood Hazard Layer", sourceUrl: floodLayer, sourceRecordId: values.length === 1 ? values[0].dfirmId : null, area: { kind: "point" as const, id: null, name: null }, period, datasetVersion: "nfhl-firm-1", modeled: false, retrievedAt: new Date(deps.now()).toISOString() };
  return { status: panelFailure ? "partial" : "ready", ...(panelFailure ? {
    reason: panelFailure.reason,
    ...(panelFailure?.retryAfter ? { retryAfter: new Date(panelFailure.retryAfter).toISOString() } : {}),
  } : {}), facts: {
    "flood.zone": { key: "flood.zone", value: values, provenance },
    "flood.sfha": { key: "flood.sfha", value: values.length === 1 ? values[0].sfha : null, provenance },
  } };
};
