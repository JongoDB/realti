import "server-only";
import type { Role } from "../authz";
import { searchNavItems } from "../search-nav";
import { countSentIntents } from "./counts";

// Call only after search membership admission. Layout and API share the same
// role visibility and search-wide badge; clients use these options for their path.
export async function readSearchNativeNav(searchId: string, role: Role) {
  const options = {
    offers: role !== "family",
    offersBadge: role === "realtor" ? await countSentIntents(searchId) : undefined,
  };
  return { options, nav: searchNavItems(searchId, `/s/${searchId}`, { ...options, surface: "phone" }) };
}
