// DEP MSI public numeric map facts, recorded 2026-11-12; no tiles, polygons or applications.
// Source: https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer
// Layer 0 at -80.05,40.35: reduced to the requested OBJECTID/ID fields.
// Layer 1 at that point and both layers at -79.9959,40.4406 returned empty features.
// These bare government numeric facts contain no copyrightable map content.
export const miningMatch = { features: [{ attributes: { OBJECTID: 4502, ID: 0 } }] };
export const empty = { features: [] };
// Synthetic second-layer match and hostile additions exercise the response contract.
// Synthetic nullable ID: feature presence is still a valid mapped match.
export const nullIdMatch = { features: [{ attributes: { OBJECTID: 1, ID: null } }] };
export const coalMatch = { features: [{ attributes: { OBJECTID: 1, ID: 0 } }] };
export const hostileMatch = { features: [{ attributes: { OBJECTID: 4502, ID: 0, owner_1: "discard", schoolRating: 10, ALR_VRA_VALB: 1 }, geometry: { rings: [] } }], population: 123 };
export const depService = "https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer";
export function depFetch(mining: unknown = miningMatch, coal: unknown = empty): typeof fetch {
  return async input => {
    const url = new URL(String(input));
    if (`${url.origin}${url.pathname}` === `${depService}/0/query`) return Response.json(mining);
    if (`${url.origin}${url.pathname}` === `${depService}/1/query`) return Response.json(coal);
    throw new Error("unknown_dep_fixture");
  };
}
