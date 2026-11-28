import "server-only";
import { listCounts, parseListState, toVoteCounts, visibleHomes } from "../../../app/s/[searchId]/list-view";
import { formatPostalAddress } from "../../address";
import { isRole, requireMember, type Role } from "../../authz";
import { readBrief } from "../../brief/commands";
import { describeBrief } from "../../brief/format";
import { effectiveBrief } from "../../brief/model";
import { briefChips } from "../../copy/list";
import { listHomes } from "../../homes/commands";
import { groupHomes } from "../../homes/group-list";
import { getSearchName, listMembers } from "../../members";
import { personName } from "../../names";
import { readSearchNativeNav } from "../../searches/native-nav";
import { listSearchSwitcher, redirectsHome } from "../../searches/switcher";
import { homeTileActions } from "../../tile-actions";
import type { HomesListData } from "./homes";

const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

export async function readHomesList(actorUserId: string | null, searchId: string, query: Record<string, string | string[]>) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  const [listed, searchName, savedBrief, memberRows, navigation, switcher] = await Promise.all([
    listHomes(access.userId, searchId), getSearchName(searchId), readBrief(searchId), listMembers(searchId),
    readSearchNativeNav(searchId, access.role), listSearchSwitcher(access.userId),
  ]);
  if (!listed.ok) return listed;
  if (searchName == null) return { ok: false as const, code: "not_found" as const };
  const members = memberRows.flatMap(row => isRole(row.role)
    ? [{ userId: row.userId, name: personName(row), role: row.role }]
    : []).sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name));
  const brief = effectiveBrief(savedBrief);
  const briefActive = describeBrief(brief).required.length > 0;
  const state = parseListState(query);
  const shown = visibleHomes(listed.homes, state, briefActive);
  // listingPhotosHidden (RLT-82a-2) is web-only for now: the native shape changes only with a nativeApi bump.
  const homes = shown.map(item => {
    const home: Omit<typeof item, "listingPhotosHidden"> & { listingPhotosHidden?: boolean } = { ...item };
    delete home.listingPhotosHidden;
    const formattedAddress = formatPostalAddress(home);
    const href = `/s/${searchId}/homes/${home.id}`;
    const links = { open: href, "open-new-tab": href, plan: `/s/${searchId}/plan?homeId=${home.id}`, listing: home.canonicalUrl, edit: `${href}/edit` };
    const actions = homeTileActions(access.role, { hasAddress: Boolean(formattedAddress), canRemove: home.canRemove })
      .map(key => key in links ? { key, href: links[key as keyof typeof links] } : { key });
    return { ...home, formattedAddress, actions };
  });
  const toVote = toVoteCounts(listed.homes, members.map(member => member.userId));
  // Supplemental readers are search-scoped but don't admit an actor. Recheck admission
  // after the reads so a fence or membership removal cannot expose a partial projection.
  const current = await requireMember(access.userId, searchId);
  if (!current.ok) return current;
  return {
    ok: true as const,
    searchId,
    searchName,
    nav: navigation.nav,
    allSearches: !redirectsHome(switcher.rows),
    viewer: { userId: access.userId, name: members.find(member => member.userId === access.userId)?.name ?? "", role: access.role },
    state,
    homes,
    groups: state.group ? groupHomes(shown, state.group).map(group => ({ key: group.key, title: group.title, homeIds: group.homes.map(home => home.id) })) : [],
    savers: listed.savers,
    counts: listCounts(listed.homes, state, briefActive),
    briefActive,
    briefSaved: savedBrief != null,
    briefChips: briefActive ? briefChips(brief) : [],
    buyerName: members.find(member => member.role === "buyer")?.name ?? null,
    householdRail: { homeCount: listed.homes.length, members: members.map(member => ({ ...member, toVote: toVote.get(member.userId) ?? 0 })) },
  } satisfies { ok: true } & HomesListData;
}
