// Synthetic empty map responses for CORE's synthetic 0,0 Census point.
// Unknown endpoints/points fail closed; there is never a network fallback.
export const e2ePropertyFactsFetch: typeof fetch = async input => {
  const url = new URL(String(input));
  const base = "https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer";
  if ([`${base}/0/query`, `${base}/1/query`].includes(`${url.origin}${url.pathname}`) && url.searchParams.get("geometry") === "0,0") {
    return Response.json({ features: [] });
  }
  throw new Error("unknown_property_facts_fixture");
};
