import zones from "../../../../tests/property-facts/fixtures/city-hall-zones.json";
import panels from "../../../../tests/property-facts/fixtures/city-hall-panels.json";
import nri from "../../../../tests/property-facts/fixtures/city-hall-nri.json";

// Runtime transport stays beside the app boundary; small public recordings live in tests/.
// RLT-35 uses a synthetic 0,0 point; map results here are fixtures only.
export const e2ePropertyFactsFetch: typeof fetch = async input => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const fixed = `${url.origin}${url.pathname}`;
  if (url.searchParams.get("geometry") === "0,0") {
    if (fixed === `${zones.source}/query`) return Response.json(zones.response);
    if (fixed === `${panels.source}/query`) return Response.json(panels.response);
    const dep = "https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer";
    if ([`${dep}/0/query`, `${dep}/1/query`].includes(fixed)) return Response.json({ features: [] });
  }
  if (fixed === `${nri.source}/query` && url.searchParams.get("where") === "TRACTFIPS='42101000500'") return Response.json(nri.response);
  throw new Error("unknown_property_facts_fixture");
};
