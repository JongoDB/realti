import { getEnv } from "@/lib/env";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { TileMenuTrigger } from "@/components/realti/tile-menu";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { inviteRoles, peopleCopy, roleNames, shortDate, type InviteRole } from "@/lib/copy/rest";
import { getSearchName, listMembers, listPendingInvites, shownName } from "@/lib/members";
import { personName } from "@/lib/names";
import { InviteSheet } from "./invite-sheet";
import { MemberMenu, PendingInviteRow } from "./people-rows";
import { PeopleProvider } from "./people-state";

export const dynamic = "force-dynamic";

const roleOrder: Record<string, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

function roleName(role: string) {
  return roleNames[role as keyof typeof roleNames] ?? roleNames.buyer;
}

const sectionTitle = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink";
const listCard = "mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface";

// Your profile: the viewer's name with a link to change it on /account, or, without one, a line
// asking for it (docs/specs/sign-in-and-account.md § People).
function ProfileRow({ name }: { name: string }) {
  const copy = peopleCopy.profile;
  return (
    <section
      aria-label={copy.title}
      className="flex min-h-16 items-center justify-between gap-3 rounded-card border border-line bg-surface py-2.5 pr-2 pl-4"
    >
      <p id="people-profile" className="min-w-0 text-[15px] leading-[1.35] text-ink">
        {name ? (
          <>
            {copy.yourName}{" "}
            <span className="font-semibold break-words">{name}</span>
          </>
        ) : (
          copy.nudge
        )}
      </p>
      <Link
        href="/account"
        aria-describedby="people-profile"
        className="inline-flex min-h-11 shrink-0 items-center rounded-control px-3 text-[15px] font-semibold text-brand transition-colors duration-150 hover:bg-brand-tint"
      >
        {name ? copy.change : copy.addName}
      </Link>
    </section>
  );
}

// ?invite=<role> opens the buyer's invite sheet on that role ("Invite realtor" on a home and on Offers).
function inviteRole(value: string | string[] | undefined): InviteRole | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text && (inviteRoles as readonly string[]).includes(text) ? (text as InviteRole) : null;
}

export default async function MembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { searchId } = await params;
  const query = (await searchParams) ?? {};
  const session = await getSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/members`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [searchName, members, pending] = await Promise.all([
    getSearchName(searchId),
    listMembers(searchId),
    listPendingInvites(searchId),
  ]);
  if (searchName == null) notFound();

  const people = members
    .map((member) => ({ ...member, shown: shownName(member.name, member.email) }))
    .sort(
      (a, b) =>
        (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || a.shown.localeCompare(b.shown, "en", { sensitivity: "base" }),
    );
  const buyer = people.find((member) => member.role === "buyer");
  const buyerName = buyer ? personName(buyer) : "the buyer";
  const isBuyer = access.role === "buyer";
  const me = people.find((member) => member.userId === session.user.id);
  const now = new Date();
  const invites = [...pending].sort((a, b) => a.email.localeCompare(b.email));

  return (
    <PeopleProvider>
      <main className="mx-auto w-full max-w-[1280px] lg:px-8 lg:pt-8 lg:pb-16">
        <div className="flex items-end justify-between gap-4 px-4 pt-2 lg:px-0 lg:pt-0">
          <div className="min-w-0">
            <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">
              {peopleCopy.title}
            </h1>
            <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">
              {peopleCopy.subtitle(people.length, searchName)}
            </p>
          </div>
          {isBuyer ? <InviteSheet searchId={searchId} searchName={searchName} openWith={inviteRole(query.invite)} /> : null}
        </div>

        <div className="mt-4 grid gap-7 px-4 pb-6 lg:mt-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6 lg:px-0 lg:pb-0">
          <div className="flex min-w-0 flex-col gap-7">
            <section aria-labelledby="people-members">
              <h2 id="people-members" className={sectionTitle}>
                {peopleCopy.members}
              </h2>
              <ul className={listCard}>
                {people.map((member) => {
                  const named = member.shown !== member.email;
                  const row = (
                    <li key={member.userId} className="flex min-h-16 items-center gap-3 px-4 py-3">
                      <Avatar name={member.shown} id={member.userId} size="lg" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] leading-[1.3] font-semibold text-ink">
                          {member.shown}
                          {member.userId === session.user.id ? (
                            <span className="font-normal text-muted"> {peopleCopy.you}</span>
                          ) : null}
                        </p>
                        {named ? <p className="truncate text-[13px] leading-[1.3] text-muted">{member.email}</p> : null}
                      </div>
                      <Badge variant={member.role === "buyer" ? "brand" : "neutral"} className="shrink-0">
                        {roleName(member.role)}
                      </Badge>
                      {isBuyer && member.role !== "buyer" ? <TileMenuTrigger /> : isBuyer ? (
                        // Keeps the buyer's badge in line with the badges beside a More button.
                        <span aria-hidden="true" className="w-9 shrink-0" />
                      ) : null}
                    </li>
                  );
                  return isBuyer && member.role !== "buyer" ? (
                    <MemberMenu key={member.userId} searchId={searchId} userId={member.userId} name={personName(member)} searchName={searchName}>
                      {row}
                    </MemberMenu>
                  ) : row;
                })}
              </ul>
              {isBuyer ? null : <p className="mt-3 text-sm text-muted">{peopleCopy.adminOnly(buyerName)}</p>}
            </section>

            {invites.length > 0 ? (
              <section aria-labelledby="people-pending">
                <h2 id="people-pending" className={sectionTitle}>
                  {peopleCopy.pending}
                </h2>
                <ul className={listCard}>
                  {invites.map((invite) => (
                    <PendingInviteRow
                      key={invite.id}
                      searchId={searchId}
                      invitationId={invite.id}
                      email={invite.email}
                      line={peopleCopy.pendingLine(roleName(invite.role), shortDate(invite.expiresAt, now))}
                      canManage={isBuyer}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          <ProfileRow name={me?.name?.trim() ?? ""} />
        </div>
      </main>
    </PeopleProvider>
  );
}
