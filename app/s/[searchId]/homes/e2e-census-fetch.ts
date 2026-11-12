// Synthetic allowlist fixtures, shaped like the public City Hall response recorded in the spec.
export function geographyFixture(kind: "pa" | "md" | "nc" | "split" | "cdp" | "rural" = "pa") {
  const state = kind === "split" ? "04" : kind === "md" ? "24" : kind === "nc" ? "37" : "42";
  const county = state === "42" ? "42101" : `${state}013`;
  const geographies: Record<string, unknown> = {
    States: [{ GEOID: state, STUSAB: { "04": "AZ", "24": "MD", "37": "NC", "42": "PA" }[state], NAME: "unused", POP: "discard" }],
    Counties: [{ GEOID: county, NAME: "County official name" }],
    "County Subdivisions": [{ GEOID: `${county}60000`, NAME: "Subdivision official name", LSADC: "25", FUNCSTAT: "A" }],
    "Census Tracts": [{ GEOID: `${county}000500`, NAME: "Census Tract 5" }],
  };
  if (kind === "pa") {
    geographies.Counties = [{ GEOID: "42101", NAME: "Philadelphia County" }];
    geographies["County Subdivisions"] = [{ GEOID: "4210160000", NAME: "Philadelphia city", LSADC: "25", FUNCSTAT: "A" }];
  }
  if (kind === "split") {
    geographies["Elementary School Districts"] = [{ GEOID: "0406300", NAME: "Phoenix Elementary District" }];
    geographies["Secondary School Districts"] = [{ GEOID: "0406330", NAME: "Phoenix Union High School District" }];
  } else geographies["Unified School Districts"] = [{ GEOID: `${state}18990`, NAME: "Unified official name" }];
  if (kind !== "rural" && kind !== "split") {
    geographies[kind === "cdp" ? "Census Designated Places" : "Incorporated Places"] = [{ GEOID: `${state}60000`, NAME: kind === "cdp" ? "King of Prussia CDP" : "Philadelphia city" }];
  }
  return { result: { input: { benchmark: { id: "4", benchmarkName: "Public_AR_Current" }, vintage: { id: "4", vintageName: "Current_Current" } }, addressMatches: [{ geographies, coordinates: { x: 0, y: 0 }, secret: "discard" }] } };
}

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
