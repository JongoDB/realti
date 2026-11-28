import "server-only";
import { z } from "zod";
import type { PropertyFactSource, SourceResult, WaterSupply } from "../model";
import { SourceFailure } from "../transport";
import { pointQuery, query } from "./arcgis";

// docs/specs/property-facts.md, EPA CWS row (RLT-51a). Community water systems only: layer 0,
// CWS version 2.1. A failure or truncated answer is never "outside every boundary".
export const waterLayer = "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0";
export const waterDatasetVersion = "cws-2.1";
const blankToNull = z.string().max(500).nullable().optional().transform(value => value?.trim() ? value.trim() : null);
const rowSchema = z.object({
  PWSID: z.string().trim().regex(/^[A-Z0-9]{3,15}$/),
  PWS_Name: z.string().trim().min(1).max(500),
  Data_Provider_Type: blankToNull,
  Model_Method: blankToNull,
  // esriFieldTypeDateOnly: "YYYY-MM-DD"; anything else is kept as unknown, not guessed.
  Original_Data_Created_Date: z.unknown().transform(value => typeof value === "string" && z.iso.date().safeParse(value).success ? value : null),
});

export const loadWater: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  // pointQuery refuses without a stored point before any request.
  const rows = await query(`${waterLayer}/query`, pointQuery(context, "PWSID,PWS_Name,Data_Provider_Type,Model_Method,Original_Data_Created_Date"), deps);
  const parsed = z.array(rowSchema).safeParse(rows);
  if (!parsed.success) throw new SourceFailure("bad_response");
  const systems = new Map<string, WaterSupply["systems"][number]>();
  for (const row of parsed.data) {
    const item = { pwsid: row.PWSID, name: row.PWS_Name, providerType: row.Data_Provider_Type, modelMethod: row.Model_Method, createdDate: row.Original_Data_Created_Date };
    if (!systems.has(item.pwsid)) systems.set(item.pwsid, item);
  }
  const sorted = [...systems.values()].sort((a, b) => a.pwsid.localeCompare(b.pwsid)).slice(0, 20);
  // As of the boundary creation date when every listed system shares one; otherwise Not on file.
  const dates = new Set(sorted.map(system => system.createdDate));
  const created = dates.size === 1 ? [...dates][0] : null;
  const value: WaterSupply = { outcome: sorted.length ? "likely_public" : "likely_private_well", systems: sorted };
  return { status: "ready", facts: { "water.supply": { key: "water.supply", value, provenance: {
    publisher: "EPA Community Water System Service Areas", sourceUrl: waterLayer, sourceRecordId: sorted.length === 1 ? sorted[0].pwsid : null,
    area: { kind: "point", id: null, name: null }, period: created ? { value: created, precision: "day" } : null, datasetVersion: waterDatasetVersion,
    // Boundaries may be modeled or incomplete (the spec's caveat note).
    modeled: true, retrievedAt: new Date(deps.now()).toISOString(),
  } } } };
};
