import "server-only";
import { censusFetch } from "../../../app/s/[searchId]/homes/census-transport";
import { importHomes } from "../../homes/import-list";
import { scheduleHomeResolutions } from "../../jurisdictions/resolve-home";
import { admitAddHome } from "./add-home-admission";
import { listingFetch } from "./add-home-transports";

export async function importAddHomes(
  actor: string | null,
  searchId: string,
  links: string,
  scheduleAfter: (callback: () => Promise<void>) => void,
) {
  const access = await admitAddHome(actor, searchId);
  if (!access.ok) return access;
  const fetchImpl = await censusFetch();
  const homeIds: string[] = [];
  const result = await importHomes(access.userId, searchId, links, await listingFetch(), homeId => { homeIds.push(homeId); });
  scheduleHomeResolutions(scheduleAfter, access.userId, searchId, homeIds, { fetchImpl });
  if (!result.ok) return result;
  return {
    ok: true as const,
    added: result.added,
    already: result.already,
    fromLink: result.fromLink,
    unread: result.unread,
    skipped: result.skipped,
    copy: result.copy,
    href: `/s/${searchId}?list=${encodeURIComponent(result.copy)}`,
    ...(result.limit ? { limit: { code: result.limit.code } } : {}),
    // Internal transport metadata: the route removes it before JSON serialization.
    retryAfter: result.limit?.retryAfter,
  };
}
