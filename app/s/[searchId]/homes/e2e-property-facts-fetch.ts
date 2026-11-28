import zones from "./e2e-property-facts-fixtures/city-hall-zones.json";
import panels from "./e2e-property-facts-fixtures/city-hall-panels.json";
import nri from "./e2e-property-facts-fixtures/city-hall-nri.json";
import water from "./e2e-property-facts-fixtures/city-hall-water.json";

// Runtime transport and its public recordings stay beside the app boundary.
// RLT-35 uses a synthetic 0,0 point; these results are fixtures only.
// Unknown endpoints and points fail closed; there is never a network fallback.
export const e2ePropertyFactsFetch: typeof fetch = async input => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const fixed = `${url.origin}${url.pathname}`;
  if (url.searchParams.get("geometry") === "0,0") {
    if (fixed === `${zones.source}/query`) return Response.json(zones.response);
    if (fixed === `${panels.source}/query`) return Response.json(panels.response);
    if (fixed === `${water.source}/query`) return Response.json(water.response);
    const dep = "https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer";
    if ([`${dep}/0/query`, `${dep}/1/query`].includes(fixed)) return Response.json({ features: [] });
  }
  if (fixed === `${nri.source}/query` && url.searchParams.get("where") === "TRACTFIPS='42101000500'") return Response.json(nri.response);
  throw new Error("unknown_property_facts_fixture");
};
