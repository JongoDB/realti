import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember, type Role } from "@/lib/authz";
import { readBrief } from "@/lib/brief/commands";
import { describeBrief } from "@/lib/brief/format";
import { effectiveBrief } from "@/lib/brief/model";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { briefChips } from "@/lib/copy/list";
import { listHomes } from "@/lib/homes/commands";
import { listingSources } from "@/lib/homes/listing-photos";
import { getSearchName, listActiveMemberships, listMembers, listPendingInvites } from "@/lib/members";
import { personName } from "@/lib/names";
import { findOwnedSearch } from "@/lib/searches/create-search";
import { HomesList } from "./homes-list";
import type { RailMember } from "./household-rail";
import { parseListState } from "./list-view";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;

const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

function one(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function isRole(role: string): role is Role {
  return role in roleOrder;
}

function signInFirst(searchId: string, query: Query): never {
  const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  const paramsText = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") paramsText.append(key, value);
    else if (Array.isArray(value)) for (const item of value) paramsText.append(key, item);
  }
  const qs = paramsText.toString();
  const callback = acceptedCallbackUrl(`/s/${searchId}${qs ? `?${qs}` : ""}`, origin);
  redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
}

// The homes list (docs/specs/ui-overhaul.md § Homes list).
export default async function SearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<Query>;
}) {
  const { searchId } = await params;
  const query = await searchParams;
  const session = await getSession();
  if (!session) signInFirst(searchId, query);
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [searchName, listed, brief, memberRows, memberships, owned] = await Promise.all([
    getSearchName(searchId),
    listHomes(session.user.id, searchId),
    readBrief(searchId),
    listMembers(searchId),
    listActiveMemberships(session.user.id),
    findOwnedSearch(session.user.id),
  ]);
  if (searchName == null || !listed.ok) notFound();

  const members: RailMember[] = memberRows
    .flatMap((row) => (isRole(row.role) ? [{ userId: row.userId, name: personName(row), role: row.role }] : []))
    .sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name));
  const buyer = members.find((member) => member.role === "buyer");
  const viewerName = members.find((member) => member.userId === session.user.id)?.name ?? personName(session.user);
  // The brief on screen scores every home: the saved brief, or until Save brief the starter
  // (docs/specs/decision-room.md). The piles and the fit meter show whenever it has a rule.
  const shownBrief = effectiveBrief(brief);
  const briefActive = describeBrief(shownBrief).required.length > 0;

  // Homes whose card shows the placeholder though their listing site may have a photo: what Get
  // listing photos reads (lib/homes/listing-photos.ts homesWithoutPhotos). Buyer and partner only.
  const household = access.role === "buyer" || access.role === "partner";
  const sites: readonly string[] = listingSources;
  const missingPhotos = household
    ? listed.homes.filter((home) => !home.imageUrl && !home.coverPhotoUrl && sites.includes(home.source)).length
    : 0;

  let getStarted = null;
  if (access.role === "buyer") {
    const invited = members.length > 1 || (await listPendingInvites(searchId)).length > 0;
    const steps = { home: listed.homes.length > 0, brief: brief != null, invite: invited };
    if (!steps.home || !steps.brief || !steps.invite) getStarted = steps;
  }

  return (
    <main className="mx-auto w-full max-w-[1280px] lg:px-8 lg:pt-8 lg:pb-16">
      <HomesList
        searchId={searchId}
        searchName={searchName}
        // "/" sends an owner with no other active membership straight back here (app/page.tsx).
        switcher={!owned || memberships.some((row) => row.searchId !== owned.id)}
        homes={listed.homes}
        savers={listed.savers}
        viewer={{ userId: session.user.id, name: viewerName, role: access.role }}
        canAddPhoto={household}
        missingPhotos={missingPhotos}
        briefActive={briefActive}
        briefChips={briefActive ? briefChips(shownBrief) : []}
        briefSaved={brief != null}
        buyerName={buyer?.name ?? null}
        members={members}
        getStarted={getStarted}
        initial={parseListState(query)}
        notice={one(query.list).trim() || null}
      />
    </main>
  );
}
