import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PropertyFactSource, Registration } from "../../model";

const service = "https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer";
// Strip unrequested fields before building the positive persisted fact.
const responseSchema = z.object({
  error: z.never().optional(),
  features: z.array(z.object({ attributes: z.object({ OBJECTID: z.number().int().nonnegative(), ID: z.number().int().nullable() }) })).max(100),
  exceededTransferLimit: z.literal(false).optional(),
});

export function mineSource(registration: Registration["sources"][number]): PropertyFactSource {
  const datasetVersion = `dep-msi-1-${createHash("sha256").update(JSON.stringify(registration)).digest("hex")}`;
  return {
    id: "pa.mine", schemaVersion: 1, datasetVersion, factKeys: registration.factKeys,
    coverage: registration.coverage, input: "point", enabled: true,
    publisher: "Pennsylvania DEP", sourceUrl: registration.sourceUrl,
    allowedUrls: [`${service}/0/query`, `${service}/1/query`], refreshMs: 90 * 86_400_000,
    async load(context, deps) {
      if (!context.point) return { status: "missing", reason: "no_context", facts: {} };
      const matches: boolean[] = [];
      // A failure on either layer leaves this source Not on file, even if the
      // other matched: the stored booleans cannot represent an unknown layer.
      // Both requests share the engine's deadline, response-byte budget and limiter.
      for (const layer of [0, 1]) {
        const url = new URL(`${service}/${layer}/query`);
        url.search = new URLSearchParams({
          f: "json", where: "1=1", geometry: `${context.point.longitude},${context.point.latitude}`,
          geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
          outFields: "OBJECTID,ID", returnGeometry: "false", resultRecordCount: "100",
        }).toString();
        const response = await deps.fetchImpl(url);
        const body = responseSchema.parse(await response.json());
        matches.push(body.features.length > 0);
      }
      return { status: "ready", facts: { "pa.mine": {
        key: "pa.mine", value: { mappedUndergroundMining: matches[0], coalPossiblyMined: matches[1] },
        provenance: {
          publisher: "Pennsylvania DEP", sourceUrl: registration.sourceUrl, sourceRecordId: null,
          area: { kind: "point", id: null, name: null }, period: null, datasetVersion,
          modeled: false, retrievedAt: new Date(deps.now()).toISOString(),
        },
      } } };
    },
  };
}
