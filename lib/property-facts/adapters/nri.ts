import "server-only";
import { z } from "zod";
import type { PropertyFactSource, SourceResult } from "../model";
import { SourceFailure } from "../transport";
import { query } from "./arcgis";

export const nriLayer = "https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0";
const rowSchema = z.object({ TRACTFIPS: z.string().regex(/^\d{11}$/), NRI_VER: z.string().trim().min(1).max(100).nullable(), ALR_VALB: z.number().finite().min(0).max(1).nullable() });
export const loadNri: PropertyFactSource["load"] = async (context, deps): Promise<SourceResult> => {
  if (!context.tractGeoid || !/^\d{11}$/.test(context.tractGeoid)) return { status: "missing", reason: "no_context", facts: {} };
  const rows = await query(`${nriLayer}/query`, { where: `TRACTFIPS='${context.tractGeoid}'`, outFields: "TRACTFIPS,NRI_VER,ALR_VALB" }, deps);
  if (!rows.length) return { status: "missing", reason: "no_match", facts: {} };
  if (rows.length !== 1) return { status: "missing", reason: "ambiguous", facts: {} };
  const parsed = rowSchema.safeParse(rows[0]);
  if (!parsed.success) throw new SourceFailure("bad_response");
  if (parsed.data.TRACTFIPS !== context.tractGeoid) return { status: "missing", reason: "no_match", facts: {} };
  if (parsed.data.ALR_VALB === null) return { status: "missing", reason: "no_match", facts: {} };
  return { status: "ready", facts: { "nri.buildingLossRate": { key: "nri.buildingLossRate", value: parsed.data.ALR_VALB, provenance: {
    publisher: "FEMA National Risk Index", sourceUrl: nriLayer, sourceRecordId: context.tractGeoid,
    area: { kind: "tract", id: context.tractGeoid, name: null }, period: parsed.data.NRI_VER ? { value: parsed.data.NRI_VER, precision: "release" } : null,
    datasetVersion: "nri-alr-valb-1", modeled: true, retrievedAt: new Date(deps.now()).toISOString(),
  } } } };
};
