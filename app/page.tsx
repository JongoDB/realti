import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountMenu } from "@/components/realti/account-menu";
import { HomeImage } from "@/components/realti/home-image";
import { Wordmark } from "@/components/realti/wordmark";
import { getSession } from "@/lib/auth";
import { firstName, realtorRef, roleNames, switcherCopy } from "@/lib/copy/rest";
import { listActiveMemberships } from "@/lib/members";
import { findOwnedSearch } from "@/lib/searches/create-search";
import { loadSearchCards, type SearchCard } from "./searches/cards";
import { CreateSearchForm } from "./searches/create-search-form";

export const dynamic = "force-dynamic";

const pageTitle = "font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]";

function roleName(role: string) {
  return roleNames[role as keyof typeof roleNames] ?? roleNames.buyer;
}

function NoHomesArt() {
  return (
    <div aria-hidden="true" className="flex aspect-[16/10] w-full items-center justify-center bg-line text-muted/70">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="size-10">
        <path d="M3 11.5 12 4l9 7.5" />
        <path d="M6.5 10v10h11V10" />
      </svg>
    </div>
  );
}

function SearchCardLink({ card }: { card: SearchCard }) {
  // Family never sees offer requests, so their card leaves the count off (docs/specs/family-role.md).
  const waiting =
    card.role !== "family" && card.sentIntentCount > 0
      ? switcherCopy.waiting(
          card.sentIntentCount,
          realtorRef(card.realtor ? firstName(card.realtor.name, card.realtor.email) : null, card.role === "realtor"),
        )
      : null;
  return (
    <Link
      href={`/s/${card.searchId}`}
      className="flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface transition-colors duration-150 hover:border-line-strong"
    >
      {card.home ? (
        <HomeImage
          cover={card.home.cover}
          imageUrl={card.home.imageUrl}
          source={card.home.source}
          street={card.home.street}
          className="aspect-[16/10] w-full"
        />
      ) : (
        <NoHomesArt />
      )}
      <div className="flex flex-1 flex-col p-4">
        <h2 className="truncate font-display text-[22px] leading-tight font-bold tracking-[-0.02em] text-ink">{card.name}</h2>
        <p className="mt-1 text-sm text-muted">{switcherCopy.meta(roleName(card.role), switcherCopy.homes(card.homeCount))}</p>
        {waiting ? (
          <span className="mt-3 inline-flex h-[26px] items-center self-start rounded-full bg-brand-tint px-2.5 text-xs font-[650] text-brand">
            {waiting}
          </span>
        ) : null}
      </div>
    </Link>
  );
}

// "/" (docs/specs/shared-search.md § Screens, the switcher rules; docs/specs/ui-overhaul.md
// § Switcher). No session goes to sign in. An owner with no other search goes straight to it.
// Someone who owns no search gets the create form above their searches.
export default async function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await searchParams;
  const session = await getSession();
  if (!session) redirect("/login");
  const owned = await findOwnedSearch(session.user.id);
  const memberships = await listActiveMemberships(session.user.id);
  const hasOther = memberships.some((row) => row.searchId !== owned?.id);
  if (owned && !hasOther) redirect(`/s/${owned.id}`);
  const cards = await loadSearchCards(memberships);
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  const fresh = !owned && cards.length === 0;

  return (
    <div className="min-h-dvh">
      <header className="h-14 bg-ground lg:h-16 lg:border-b lg:border-line lg:bg-surface">
        <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:px-8">
          <Wordmark />
          <AccountMenu user={user} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1280px] px-4 pt-2 pb-10 lg:px-8 lg:pt-8 lg:pb-16">
        <h1 className={pageTitle}>{fresh ? switcherCopy.titleNew : switcherCopy.title}</h1>
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">
          {fresh ? switcherCopy.subtitleNew : switcherCopy.subtitle}
        </p>
        {owned ? null : (
          <div className="mt-5 lg:mt-6">
            <CreateSearchForm titled={!fresh} />
          </div>
        )}
        {cards.length > 0 ? (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((card) => (
              <li key={card.searchId}>
                <SearchCardLink card={card} />
              </li>
            ))}
          </ul>
        ) : null}
      </main>
    </div>
  );
}
