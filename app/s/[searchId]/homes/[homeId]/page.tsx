import { notFound, redirect } from "next/navigation";
import { OfferStatusPill } from "@/components/realti/offer-status";
import { PriceText } from "@/components/realti/price-text";
import { StatGrid } from "@/components/realti/stat-grid";
import { StatusPill } from "@/components/realti/status-pill";
import { formatPostalAddress } from "@/lib/address";
import { getSession } from "@/lib/auth";
import { isRole, requireMember } from "@/lib/authz";
import { readBrief } from "@/lib/brief/commands";
import { starterBrief } from "@/lib/brief/model";
import { briefFit } from "@/lib/brief/score";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { duplicateHomeCopy, homeStaysCopy, listingSiteName, offerEmailFailed } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { firstName, offersCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { getHome } from "@/lib/homes/commands";
import {
  cityLine,
  detailRealtorName,
  extrasHits,
  factRows,
  fitRows,
  pricePerSqftCents,
  relativeTime,
  shortDate,
  verdictRows,
} from "@/lib/homes/detail-view";
import { listMembers, shownName } from "@/lib/members";
import { formatMoney } from "@/lib/money";
import { confirmedByName, offerPill, offerSteps } from "@/lib/offers/status-view";
import { cn } from "@/lib/utils";
import { Conversation, type ThreadItem } from "./conversation";
import { FactsCard, FitCard, Notice } from "./detail-cards";
import { DetailProvider } from "./detail-state";
import { CopyAddressButton, RemoveHomeButton } from "./home-actions";
import { offerDraftFrom } from "./offer-draft";
import { OfferAskButton, OfferAskCard, OfferStatusCard, type OfferStatusView } from "./offer-form";
import { AllHomesLink, HomeGallery, type Slide } from "./photo-gallery";
import { VerdictCard } from "./verdict-card";
import { PanelVote, VoteBar } from "./vote-controls";

export const dynamic = "force-dynamic";

function ExternalIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="13" height="13" x="9" y="9" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

const outlineButton =
  "flex h-11 items-center justify-center gap-[7px] rounded-control border border-line-strong bg-surface px-2 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-ground";

const roleOrder: Record<string, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };
const roleRank = (role: string) => roleOrder[role] ?? 9;

type ThreadSource = {
  id: string;
  authorDisplayName: string;
  formerMember: boolean;
  createdAt: string;
  body: string;
  canDelete: boolean;
  canEdit?: boolean;
};

// The home page (docs/specs/ui-overhaul.md § Home detail; docs/mockups/Detail.dc.html and
// DesktopDetail.dc.html). Phone: the hero, the header, the cards, and the vote bar in place of the
// tab bar. Desktop: the banner, the cards on the left, and the sticky decision panel on the right.
export default async function HomeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams: Promise<{ duplicate?: string; error?: string; offerEmail?: string }>;
}) {
  const { searchId, homeId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/${homeId}`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const loaded = await getHome(session.user.id, searchId, homeId);
  if (!loaded.ok) notFound();
  const query = await searchParams;
  const { home } = loaded;
  const { facts, can } = home;
  const [savedBrief, memberRows] = await Promise.all([readBrief(searchId), listMembers(searchId)]);
  const now = new Date();

  const members = memberRows.flatMap((member) =>
    isRole(member.role)
      ? [{ userId: member.userId, name: shownName(member.name, member.email), rawName: member.name, role: member.role }]
      : [],
  );
  const realtor = detailRealtorName(members.map((member) => ({ name: member.rawName, role: member.role })));
  const household = access.role === "buyer" || access.role === "partner";
  const site = listingSiteName(home.source);
  const openLabel = detailCopy.openOn(site ?? home.displayHost);
  const city = cityLine(facts);
  const street = facts.addressLine?.trim() || city || detailCopy.untitledHome;
  const address = formatPostalAddress(facts) || null;
  const perSqft = pricePerSqftCents(facts.priceCents, facts.sqft);
  const editHref = can.editFacts ? `/s/${searchId}/homes/${homeId}/edit` : null;
  const keptForOffer = home.offerHistory.some(
    (offer) => offer.status === "sent" || offer.status === "acknowledged" || offer.status === "withdrawn",
  );
  const canRemove = can.deleteHome && !keptForOffer;
  const offer = home.offerIntent;
  // The one-line disclaimer goes wherever an offer request can be asked for or seen.
  const showDisclaimer = can.createOffer || offer != null;
  // A request reads as it does on Offers: the realtor reads their own as "you"
  // (docs/specs/ui-overhaul.md § Offers; lib/offers/status-view.ts).
  const viewerIsRealtor = access.role === "realtor";
  const waitingOn = viewerIsRealtor ? { name: "you", you: true } : { name: realtor, you: false };
  const offerView: OfferStatusView | null = offer
    ? (() => {
        const people = [...memberRows].sort((a, b) => roleRank(a.role) - roleRank(b.role));
        const buyerRow = people.find((member) => member.role === "buyer");
        const confirmedBy = confirmedByName(offer, waitingOn, {
          realtor: viewerIsRealtor,
          name: shownName(session.user.name, session.user.email),
        });
        return {
          pill: offerPill(offer, waitingOn, confirmedBy),
          steps: offerSteps(offer, waitingOn, confirmedBy, (iso) => (iso ? shortDate(iso, now) : null)),
          draftNote:
            offer.status === "draft"
              ? offersCopy.draftNote(
                  people
                    .filter((member) => member.role === "buyer" || member.role === "partner")
                    .map((member) => firstName(member.name, member.email)),
                )
              : null,
          addressee: waitingOn.name,
          buyer: buyerRow ? firstName(buyerRow.name, buyerRow.email) : "the buyer",
        };
      })()
    : null;

  const slides: Slide[] = [
    ...home.photos.map((photo) => ({ id: photo.id, kind: "photo" as const, url: photo.url, canDelete: photo.canDelete })),
    ...(home.imageUrl ? [{ id: "listing", kind: "listing" as const, url: home.imageUrl, canDelete: false }] : []),
  ];

  // getHome scores the starter brief until the buyer saves one, as the list's piles do.
  const brief = savedBrief ?? starterBrief;
  const fit = home.brief ? briefFit(home.brief) : null;
  const rows = home.brief ? fitRows(brief, home.brief, { ...facts, traits: home.traits }) : [];
  const extras = home.brief ? extrasHits(home.brief) : null;

  // Comments carry the author's name, not their id. Key their avatar by the member's id when the
  // name is unambiguous, so a person has the same color here as in the verdict and on the list.
  const named = new Map<string, string | null>();
  for (const person of [...members, ...home.votes.map((vote) => ({ userId: vote.userId, name: vote.displayName }))]) {
    const known = named.get(person.name);
    named.set(person.name, known === undefined || known === person.userId ? person.userId : null);
  }
  const thread = (items: readonly ThreadSource[]): ThreadItem[] =>
    items.map((item) => ({
      id: item.id,
      author: item.authorDisplayName,
      avatarKey: named.get(item.authorDisplayName) ?? item.authorDisplayName,
      formerMember: item.formerMember,
      when: relativeTime(item.createdAt, now),
      body: item.body,
      canDelete: item.canDelete,
      canEdit: item.canEdit ?? false,
    }));

  const removeRow = canRemove ? (
    <RemoveHomeButton searchId={searchId} homeId={homeId} street={street} />
  ) : can.deleteHome && keptForOffer ? (
    <p className="max-w-[36ch] py-2 text-center text-[13px] text-muted">{homeStaysCopy}</p>
  ) : null;

  return (
    <DetailProvider
      searchId={searchId}
      homeId={homeId}
      realtor={realtor}
      myVote={{ vote: home.myVote?.vote ?? null, note: home.myVote?.note ?? null }}
      offerDraft={offerDraftFrom(offer)}
    >
      <main className="mx-auto w-full max-w-[1280px] pb-[136px] lg:px-8 lg:pt-5 lg:pb-16">
        <AllHomesLink searchId={searchId} />
        <HomeGallery
          searchId={searchId}
          homeId={homeId}
          street={street}
          source={home.source}
          site={site}
          slides={slides}
          canManage={can.editFacts}
          canRemove={canRemove}
          openLabel={openLabel}
          openHref={home.canonicalUrl}
          address={address}
        />

        <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-4 lg:mx-0 lg:mt-7 lg:max-w-none lg:flex-row lg:flex-wrap lg:items-start lg:gap-8 lg:px-0 lg:pt-0">
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[999_1_560px] lg:gap-5">
            {query.duplicate === "1" ? <Notice tone="info">{duplicateHomeCopy}</Notice> : null}
            {query.offerEmail === "failed" ? <Notice tone="info">{offerEmailFailed}</Notice> : null}
            {query.error ? <Notice tone="error">{errorMessage(query.error)}</Notice> : null}

            <div className="flex flex-col">
              <div className="order-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
                <StatusPill status={facts.status} variant="tinted" />
                <span>{detailCopy.addedBy(home.added.name, shortDate(home.added.createdAt, now), home.added.formerMember)}</span>
              </div>
              <h1 className="order-4 mt-3.5 text-base leading-[1.3] font-[550] lg:order-2 lg:mt-3 lg:font-display lg:text-4xl lg:leading-[1.1] lg:font-bold lg:tracking-[-0.03em]">
                {street}
              </h1>
              {city && city !== street ? (
                <p className="order-5 text-[15px] leading-[1.3] text-muted lg:order-3 lg:mt-1 lg:text-[17px]">{city}</p>
              ) : null}
              <div className="order-2 mt-2.5 lg:hidden">
                <PriceText cents={facts.priceCents} size="detail" />
              </div>
              <StatGrid
                beds={facts.beds}
                baths={facts.baths}
                sqft={facts.sqft}
                lotSqft={facts.lotSqft}
                yearBuilt={facts.yearBuilt}
                className="order-3 mt-3.5 lg:order-4 lg:mt-[18px]"
              />
              <div className="order-6 mt-3.5 grid grid-cols-2 gap-2 lg:hidden">
                <a
                  href={home.canonicalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(outlineButton, "min-w-0 px-1")}
                >
                  <span className="truncate">{openLabel}</span>
                  <ExternalIcon size={15} />
                </a>
                {address ? (
                  <CopyAddressButton address={address} className={outlineButton}>
                    <CopyIcon />
                    {detailCopy.copyAddress}
                  </CopyAddressButton>
                ) : null}
              </div>
            </div>

            <div className="contents lg:grid lg:grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] lg:items-start lg:gap-5">
              <VerdictCard
                rows={verdictRows({
                  members: members.map(({ userId, name, role }) => ({ userId, name, role })),
                  votes: home.votes,
                  viewerId: session.user.id,
                })}
              />
              {fit ? (
                <FitCard
                  rows={rows}
                  fit={fit}
                  extras={extras ? detailCopy.extras(extras.hits, extras.total) : null}
                  editHref={editHref}
                />
              ) : null}
            </div>

            <FactsCard
              rows={factRows(facts, home.traits)}
              editHref={editHref}
              readFrom={site ? detailCopy.readFrom(site, shortDate(home.added.createdAt, now)) : null}
            />

            <Conversation
              comments={thread(home.comments)}
              notes={home.householdNotes ? thread(home.householdNotes) : undefined}
            />

            {offer && offerView ? <OfferStatusCard offer={offer} view={offerView} can={can} household={household} /> : null}
            {can.createOffer ? <OfferAskCard /> : null}
            {removeRow ? <div className="flex justify-center pt-1 pb-2 lg:hidden">{removeRow}</div> : null}
          </div>

          <aside
            aria-label={detailCopy.decide}
            className="hidden min-w-0 flex-[1_1_320px] flex-col gap-3.5 lg:sticky lg:top-6 lg:flex"
          >
            <section className="rounded-[20px] border border-line bg-surface p-[22px] shadow-[0_12px_32px_rgb(24_33_43/0.07)]">
              <PriceText cents={facts.priceCents} size="panel" className="block" />
              {perSqft != null ? (
                <div className="mt-1.5 text-sm text-muted">{detailCopy.perSqft(formatMoney(perSqft))}</div>
              ) : null}
              <div className="my-[18px] h-px bg-line/70" />
              <div className="flex flex-col">
                <PanelVote />
              </div>
              <div className="mt-3.5 mb-[18px] h-px bg-line/70" />
              {can.createOffer ? <OfferAskButton /> : null}
              {!can.createOffer && offer && offerView ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <OfferStatusPill pill={offerView.pill} className="max-w-full" />
                  <span className="text-[15px] font-semibold tabular-nums">{formatMoney(offer.offerPriceCents)}</span>
                </div>
              ) : null}
              <div className={cn("grid grid-cols-2 gap-2", (can.createOffer || offer) && "mt-2")}>
                <a
                  href={home.canonicalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(outlineButton, "min-w-0 gap-1.5 px-1")}
                >
                  <span className="truncate">{openLabel}</span>
                  <ExternalIcon size={14} />
                </a>
                {address ? (
                  <CopyAddressButton address={address} className={cn(outlineButton, "px-1 whitespace-nowrap")}>
                    {detailCopy.copyAddress}
                  </CopyAddressButton>
                ) : null}
              </div>
              {showDisclaimer ? (
                <p className="mt-3.5 text-xs leading-normal text-muted">{detailCopy.offerDisclaimer(waitingOn.name)}</p>
              ) : null}
            </section>
            {removeRow ? <div className="flex justify-center">{removeRow}</div> : null}
          </aside>
        </div>
        <VoteBar />
      </main>
    </DetailProvider>
  );
}
