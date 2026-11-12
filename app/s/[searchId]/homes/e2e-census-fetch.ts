import { geographyFixture } from "../../../../tests/jurisdictions/fixtures";

// Every E2E request terminates here; unknown addresses get a local failed lookup.
export const e2eCensusFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.origin !== "https://geocoding.geo.census.gov" || url.pathname !== "/geocoder/geographies/address") throw new Error("Unexpected E2E Census endpoint");
  const street = url.searchParams.get("street");
  if (street === "1400 John F Kennedy Blvd") return Response.json(geographyFixture("pa"));
  if (street === "200 W Washington St") return Response.json(geographyFixture("split"));
  if (street === "160 N Gulph Rd") return Response.json(geographyFixture("cdp"));
  if (street === "100 Rural Township Rd") return Response.json(geographyFixture("rural"));
  if (street === "100 Partial Coverage Rd") {
    const body = geographyFixture("split");
    delete body.result.addressMatches[0].geographies["Secondary School Districts"];
    return Response.json(body);
  }
  return new Response("", { status: 400 });
};
