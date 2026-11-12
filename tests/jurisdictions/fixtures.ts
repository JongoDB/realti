import { geographyFixture } from "../../app/s/[searchId]/homes/e2e-census-fetch";
export { geographyFixture };

export function fixtureFetch(kind: Parameters<typeof geographyFixture>[0] = "pa"): typeof fetch {
  return async () => Response.json(geographyFixture(kind));
}
export const publicAddress = { addressLine: "1400 John F Kennedy Blvd", city: "Philadelphia", state: "PA", zip: "19107" };
