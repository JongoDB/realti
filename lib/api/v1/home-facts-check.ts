import "server-only";
import { censusFetch } from "../../../app/s/[searchId]/homes/census-transport";
import { propertyFactsDeps } from "../../../app/s/[searchId]/homes/property-facts-transport";
import { resolveHome } from "../../jurisdictions/resolve-home";
import { ensureHomeFacts } from "../../property-facts/resolve-home";
import { shouldScheduleHomeFacts } from "../../property-facts/scheduling";
import { admitHomeDetail } from "./home-detail-admission";

// An explicit native check runs the page's existing repair pair. The passive
// detail reader never calls this adapter or schedules these callbacks.
export async function checkHomeFacts(
  actor: string | null,
  searchId: string,
  homeId: string,
  scheduleAfter: (callback: () => Promise<void>) => void,
) {
  const access = await admitHomeDetail(actor, searchId, homeId);
  if (!access.ok) return access;
  const started = Date.now();
  let scheduleFacts = false;
  try {
    const resolution = await resolveHome(access.userId, searchId, homeId, { fetchImpl: await censusFetch(), mode: "render" });
    scheduleFacts = shouldScheduleHomeFacts(resolution.status);
  } catch {
    // Match the page's fixed best-effort diagnostic, never an exception payload.
    console.info(JSON.stringify({ homeId, status: "unavailable", elapsedMs: Math.max(0, Date.now() - started), errorCode: "internal" }));
  }
  // The page loads the authorized home again after resolution. Check the same
  // authority here without loading a second full detail DTO just to discard it.
  const current = await admitHomeDetail(access.userId, searchId, homeId);
  if (!current.ok) return current;
  if (scheduleFacts) {
    const deps = await propertyFactsDeps();
    scheduleAfter(() => ensureHomeFacts(current.userId, searchId, homeId, deps));
  }
  return { ok: true as const, scheduled: scheduleFacts };
}
