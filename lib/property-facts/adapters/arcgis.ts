import "server-only";
import { z } from "zod";
import type { PropertyFactsContext, SourceDependencies } from "../model";
import { SourceFailure } from "../transport";

const responseSchema = z.object({ features: z.array(z.object({ attributes: z.record(z.string(), z.unknown()) })).max(100), exceededTransferLimit: z.literal(false).optional() });
export async function query(url: string, params: Record<string, string>, deps: SourceDependencies) {
  const response = await deps.fetchImpl(`${url}?${new URLSearchParams({ f: "json", returnGeometry: "false", ...params })}`, { cache: "no-store" });
  const raw: unknown = await response.json();
  const result = responseSchema.safeParse(raw);
  if (!response.ok || !result.success || raw && typeof raw === "object" && "error" in raw) throw new SourceFailure("bad_response");
  return result.data.features.map(feature => feature.attributes);
}
export function pointQuery(context: PropertyFactsContext, outFields: string): Record<string, string> {
  if (!context.point) throw new SourceFailure("no_context");
  return { where: "1=1", geometry: `${context.point.longitude},${context.point.latitude}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields, resultRecordCount: "100" };
}
