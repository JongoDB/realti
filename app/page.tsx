import { canDeleteSearch, getSearchDeletionStatus } from "@/lib/data-rights/deletion";
import { dataRightsCopy, deletionTimestamp } from "@/lib/copy/data-rights";
import { headers } from "next/headers";
import { isNativeShell } from "@/lib/native/shell";
import Link from "next/link";
import { redirect } from "next/navigation";
import { HomeImage } from "@/components/realti/home-image";
import { PasskeyOffer } from "@/components/realti/passkey-offer";
import { SearchTileMenu } from "@/components/realti/search-tile-menu";
import { SiteHeader } from "@/components/realti/site-header";
import { TileMenuTrigger } from "@/components/realti/tile-menu";
import { getSession, isFreshSession } from "@/lib/auth";
import { realtorRef, roleNames, switcherCopy } from "@/lib/copy/rest";
import { personName, realtorName } from "@/lib/names";
import { listSearchSwitcher, redirectsHome } from "@/lib/searches/switcher";
import { ownedSearchCap } from "@/lib/searches/switcher-types";
import { leaveSearchCopy, searchManagementCopy as copy } from "@/lib/copy/search-management";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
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
  if (card.deletion) return (
    <SearchTileMenu searchId={card.searchId} name={card.name} role={card.role} buyer="" onDeal={false} scheduled>
      <article aria-label={card.deletion.name ?? dataRightsCopy.scheduledTitle} className="relative h-full rounded-card border border-line bg-surface p-4 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-brand">
        {card.role === "buyer" ? <TileMenuTrigger /> : null}
        <h2 className="pr-10 font-display text-[22px] leading-tight font-bold break-words text-ink">{card.role === "buyer" ? <Link href={`/s/${card.searchId}`} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">{card.deletion.name}</Link> : dataRightsCopy.scheduledTitle}</h2>
        <p className="mt-3 text-sm text-muted">{dataRightsCopy.notice(deletionTimestamp(card.deletion.requestedAt))}</p>
        {card.role === "buyer" ? <p className="mt-3 text-sm text-muted">{dataRightsCopy.deadline(deletionTimestamp(card.deletion.purgeAfter))}</p> : null}
      </article>
    </SearchTileMenu>
  );
  // Family never sees offer requests, so their card leaves the count off (docs/specs/family-role.md).
  const waiting =
    card.role !== "family" && card.sentIntentCount > 0
      ? switcherCopy.waiting(
          card.sentIntentCount,
          realtorRef(realtorName(card.realtors), card.role === "realtor"),
        )
      : null;
  return (
    <SearchTileMenu searchId={card.searchId} name={card.name} role={card.role} buyer={card.buyer ? personName(card.buyer) : leaveSearchCopy.buyerFallback} onDeal={card.onDeal} canDelete={canDeleteSearch(card.role)}>
      <article
        aria-label={card.name}
        className="relative flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface transition-colors duration-150 hover:border-line-strong has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-brand"
      >
        <TileMenuTrigger />
        {card.home ? (
          <HomeImage
            cover={card.home.cover}
            imageUrl={card.home.imageUrl}
            source={card.home.source}
            street={card.home.street}
            photosHidden={card.home.photosHidden}
            className="aspect-[16/10] w-full"
          />
        ) : (
          <NoHomesArt />
        )}
        <div className="flex flex-1 flex-col p-4">
          <h2 className="truncate font-display text-[22px] leading-tight font-bold tracking-[-0.02em] text-ink">
            <Link href={`/s/${card.searchId}`} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">{card.name}</Link>
          </h2>
          <p className="mt-1 text-sm text-muted">{switcherCopy.meta(roleName(card.role), switcherCopy.homes(card.homeCount))}</p>
          {card.buyer ? <p className="mt-1 text-sm text-muted">{copy.sharedBy(personName(card.buyer))}</p> : null}
          {waiting ? (
            <span className="mt-3 inline-flex h-[26px] items-center self-start rounded-full bg-brand-tint px-2.5 text-xs font-[650] text-brand">
              {waiting}
            </span>
          ) : null}
        </div>
      </article>
    </SearchTileMenu>
  );
}

// "/" (docs/specs/shared-search.md § Screens, the switcher rules; docs/specs/ui-overhaul.md
// § Switcher, amended by search-management.md). A single owned membership redirects.
// Someone who owns no search gets the create form above their searches.
export default async function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const left = query?.left === "1";
  const session = await getSession();
  if (!session) redirect("/login");
  const { rows, ownedCount } = await listSearchSwitcher(session.user.id);
  if (redirectsHome(rows) && !left) redirect(`/s/${rows[0].searchId}`);
  const statuses = await Promise.all(rows.map(row => row.deletionRequestId ? getSearchDeletionStatus(session.user.id, row.searchId) : Promise.resolve(null)));
  const active = await loadSearchCards(rows.filter((row, index) => !row.deletionRequestId && !statuses[index]), session.user.id);
  const activeById = new Map(active.map(card => [card.searchId, card]));
  const cards: SearchCard[] = rows.flatMap((row, index) => {
    const deletion = statuses[index];
    if (deletion) return [{ searchId: row.searchId, name: deletion.name ?? dataRightsCopy.scheduledTitle, role: row.role, deletion, buyer: null, onDeal: false, home: null, homeCount: 0, sentIntentCount: 0, realtors: [] }];
    const card = activeById.get(row.searchId);
    return card ? [card] : [];
  });
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  const shell = isNativeShell((await headers()).get("user-agent"));
  const fresh = ownedCount === 0 && cards.length === 0;

  return (
    <div className="min-h-dvh" data-shell={shell ? "ios" : undefined}>
      <SiteHeader user={user} />
      <main className="mx-auto w-full max-w-[1280px] px-4 pt-2 pb-10 lg:px-8 lg:pt-8 lg:pb-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className={pageTitle}>{fresh ? switcherCopy.titleNew : switcherCopy.title}</h1>
          {ownedCount > 0 && ownedCount < ownedSearchCap ? <Button asChild><Link href="/searches/new">{copy.newSearch}</Link></Button> : null}
        </div>
        {ownedCount >= ownedSearchCap ? <p className="mt-3 max-w-xl text-sm text-muted">{canDeleteSearch("buyer") ? dataRightsCopy.searchCap : errorMessage("search_cap")}</p> : null}
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">
          {fresh ? switcherCopy.subtitleNew : switcherCopy.subtitle}
        </p>
        {left ? <p role="status" className="mt-4 text-sm font-medium text-ink">{leaveSearchCopy.left}</p> : null}
        {ownedCount > 0 ? null : (
          <div className="mt-5 lg:mt-6">
            <CreateSearchForm titled={!fresh} deletionEnabled={canDeleteSearch("buyer")} />
          </div>
        )}
        {[true, false].map((owned) => {
          const group = cards.filter((card) => (card.role === "buyer") === owned);
          if (!group.length) return null;
          const grouped = cards.some((card) => card.role === "buyer") && cards.some((card) => card.role !== "buyer");
          return <section key={String(owned)} className="mt-6" aria-label={grouped ? (owned ? copy.owned : copy.shared) : undefined}>
            {grouped ? <h2 className="mb-3 text-lg font-semibold text-ink">{owned ? copy.owned : copy.shared}</h2> : null}
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {group.map((card) => <li key={card.searchId}><SearchCardLink card={card} /></li>)}
            </ul>
          </section>;
        })}
      </main>
      {!shell && <PasskeyOffer fresh={isFreshSession(session.session.createdAt)} />}
    </div>
  );
}
