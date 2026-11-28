import "server-only";
import { loadSearchCards } from "../../../app/searches/cards";
import { isRole } from "../../authz";
import { canDeleteSearch, getSearchDeletionStatus } from "../../data-rights/deletion";
import { noRealtor } from "../../names";
import { listSearchSwitcher, redirectsHome } from "../../searches/switcher";
import { ownedSearchCap } from "../../searches/switcher-types";
import { searchTileActions } from "../../tile-actions";
import { deletionStatusView } from "./searches-recovery";
import type { SearchAction, SearchesListData, SearchesListRow } from "./searches";

// Native tiles contain display names only; the web naming helper's email
// fallback is deliberately not part of this public projection.
const displayName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

function actionsFor(searchId: string, role: string, scheduled = false): SearchAction[] {
  const hrefs = { open: `/s/${searchId}`, "open-new-tab": `/s/${searchId}`, rename: `/s/${searchId}/settings`,
    invite: `/s/${searchId}/members?invite=partner`, delete: `/s/${searchId}/settings#delete-search` };
  return searchTileActions(role, { scheduled, canDelete: canDeleteSearch(role) })
    .map(key => key in hrefs ? { key, href: hrefs[key as keyof typeof hrefs] } : { key });
}

export async function readSearchesList(actorUserId: string | null, left = false) {
  if (!actorUserId) return { ok: false as const, code: "unauthenticated" as const };
  const before = await listSearchSwitcher(actorUserId);
  const recognized = before.rows.filter(row => isRole(row.role));
  // Never give normal card readers a fenced search, even if a flag is off.
  const statuses = await Promise.all(recognized.map(row => row.deletionRequestId
    ? getSearchDeletionStatus(actorUserId, row.searchId) : Promise.resolve(null)));
  const normal = recognized.filter((row, index) => !row.deletionRequestId && !statuses[index]);
  const cards = await loadSearchCards(normal, actorUserId);
  const byId = new Map(cards.map(card => [card.searchId, card]));
  // Supplemental card readers do not admit actors. Re-read memberships/fences
  // after all reads; a removed, re-roled, or newly fenced row is omitted.
  const current = await listSearchSwitcher(actorUserId);
  const currentById = new Map(current.rows.map(row => [row.searchId, row]));
  const rows: SearchesListRow[] = [];
  for (const [index, previous] of recognized.entries()) {
    const row = currentById.get(previous.searchId);
    if (!row || row.role !== previous.role || row.deletionRequestId !== previous.deletionRequestId) continue;
    const deletion = statuses[index];
    if (row.deletionRequestId) {
      if (deletion) rows.push({ searchId: row.searchId, role: row.role, owned: row.owned,
        actions: actionsFor(row.searchId, row.role, true), deletion: deletionStatusView(deletion) });
      continue;
    }
    const card = byId.get(row.searchId);
    if (!card) continue;
    rows.push({ searchId: row.searchId, name: card.name, role: row.role, owned: row.owned,
      homeCount: card.homeCount, sharedBy: card.buyer ? displayName(card.buyer.name) ?? "the buyer" : null,
      realtorName: card.realtors.map(person => displayName(person.name)).filter((name): name is string => name !== null)
        .sort((a, b) => a.localeCompare(b))[0] ?? noRealtor,
      // photosHidden (RLT-82a-2) is web-only until a nativeApi bump.
      onDeal: card.onDeal, home: card.home && { street: card.home.street, source: card.home.source, imageUrl: card.home.imageUrl, cover: card.home.cover }, actions: actionsFor(row.searchId, row.role),
      ...(row.role === "family" ? {} : { sentIntentCount: card.sentIntentCount }) });
  }
  const admitted = new Set(rows.map(row => row.searchId));
  const visible = current.rows.filter(row => admitted.has(row.searchId));
  return { ok: true as const, rows, ownedCount: current.ownedCount, ownedSearchCap,
    deletionEnabled: current.deletionEnabled === true,
    redirectHref: !left && redirectsHome(visible) ? `/s/${visible[0].searchId}` : null } satisfies { ok: true } & SearchesListData;
}
