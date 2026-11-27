import "server-only";
import { censusFetch } from "../../../app/s/[searchId]/homes/census-transport";
import { propertyFactsDeps } from "../../../app/s/[searchId]/homes/property-facts-transport";
import { saveHome } from "../../homes/commands";
import { scheduleHomeResolution } from "../../jurisdictions/resolve-home";
import { ensureHomeFacts } from "../../property-facts/resolve-home";
import type { AddHomeSaveRequest } from "./add-home";

export async function saveAddHome(
  actor: string,
  searchId: string,
  input: AddHomeSaveRequest,
  schedule: (callback: () => Promise<void>) => void,
) {
  // Resolve both before publication, as the browser action does: invalid local
  // fixture configuration must not leave a committed home behind.
  const fetchImpl = await censusFetch();
  const factsDeps = await propertyFactsDeps();
  // The strict wire schema checks primitive types; the command validates the
  // narrower enum/range types in HomeFactsInput without coercing their values.
  const result = await saveHome(actor, searchId, input as Parameters<typeof saveHome>[2]);
  if (!result.ok) {
    if (result.code === "duplicate_home") return { ...result, href: `/s/${searchId}/homes/${result.homeId}` };
    if (["invalid_url", "https_required", "host_not_allowed"].includes(result.code)) return { ...result, field: "url" };
    return result;
  }
  scheduleHomeResolution(schedule, actor, searchId, result.homeId, { fetchImpl }, async (homeId, resolution) => {
    if (!["denied", "raced", "interrupted", "pending"].includes(resolution.status)) {
      await ensureHomeFacts(actor, searchId, homeId, factsDeps);
    }
  });
  return { ok: true as const, homeId: result.homeId, href: `/s/${searchId}/homes/${result.homeId}` };
}
