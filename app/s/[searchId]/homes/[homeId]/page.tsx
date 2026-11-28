import {
  getRenderSession,
  readRenderBrief,
  listRenderMembers,
} from "@/lib/request-reads";
import { getEnv } from "@/lib/env";
import { resolveHome } from "@/lib/jurisdictions/resolve-home";
import { after } from "next/server";
import { ensureHomeFacts } from "@/lib/property-facts/resolve-home";
import { readHomeFacts } from "@/lib/property-facts/read";
import { propertyFactsDeps } from "../property-facts-transport";
import { PropertyFactsPanel } from "./property-facts-panel";
import { censusFetch } from "../census-transport";
import { JurisdictionsCard } from "./jurisdictions-card";
import { notFound, redirect } from "next/navigation";
import { OfferStatusPill } from "@/components/realti/offer-status";
import { PriceText } from "@/components/realti/price-text";
import { StatGrid } from "@/components/realti/stat-grid";
import { StatusPill } from "@/components/realti/status-pill";
import { formatPostalAddress } from "@/lib/address";
import { mapLinks, type MapLinks } from "@/lib/homes/map-links";
import { isRole, requireRenderMember } from "@/lib/authz";
import { effectiveBrief } from "@/lib/brief/model";
import { briefFit } from "@/lib/brief/score";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { homeStaysCopy, listingSiteName } from "@/lib/copy";
import { detailCopy, sentenceStart } from "@/lib/copy/detail";
import { offersCopy, realtorRef } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { getHome } from "@/lib/homes/commands";
import { gallerySlides, listingPhotos } from "@/lib/homes/gallery";
import {
  cityLine,
  extrasHits,
  factRows,
  fitRows,
  pricePerSqftCents,
  relativeTime,
  shortDate,
  verdictRows,
} from "@/lib/homes/detail-view";
import { formatMoney } from "@/lib/money";
import { personName, realtorName } from "@/lib/names";
import { shouldScheduleHomeFacts } from "@/lib/property-facts/scheduling";
import { confirmedByName, draftReaderNames, offerPill, offerSteps } from "@/lib/offers/status-view";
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
export const maxDuration = 90;

// Satellite and Traffic open Google Maps in a new tab (docs/specs/property-map.md, RLT-190).
// Plain links: nothing is requested from Google until someone opens one.
function MapViewLinks({ links, className, id }: { links: MapLinks; className?: string; id: string }) {
  const link = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={`${id}-description`} className={cn(outlineButton, "min-w-0 px-1")}>
      <span className="truncate">{label}</span>
      <ExternalIcon size={14} />
    </a>
  );
  return (
    <div className={className}>
      <p id={`${id}-description`} className="sr-only">{detailCopy.opensGoogleMaps}</p>
      {links.kind === "layers" ? (
        <div className="grid grid-cols-2 gap-2">
          {link(links.satellite, detailCopy.satelliteView)}
          {link(links.traffic, detailCopy.trafficView)}
        </div>
      ) : (
        <div className="grid">{link(links.search, detailCopy.viewOnGoogleMaps)}</div>
      )}
      <p className="mt-1.5 text-xs leading-normal text-pretty text-muted">{detailCopy.mapNote}</p>
    </div>
  );
}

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
  authorUserId: string;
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
  // The list's Remove home lands here with ?error= when the home can't go (deleteHomeAction).
  searchParams: Promise<{ error?: string }>;
}) {
  const { searchId, homeId } = await params;
  const session = await getRenderSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/${homeId}`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireRenderMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const repairStarted = new Date().getTime();
  let scheduleFacts = false;
  try {
    const resolution = await resolveHome(session.user.id, searchId, homeId, { fetchImpl: await censusFetch(), mode: "render" });
    scheduleFacts = shouldScheduleHomeFacts(resolution.status);
  }
  catch {
    console.info(JSON.stringify({ homeId, status: "unavailable", elapsedMs: Math.max(0, new Date().getTime() - repairStarted), errorCode: "internal" }));
  }
  const loaded = await getHome(session.user.id, searchId, homeId);
  if (!loaded.ok) notFound();
  const actor = session.user.id;
  if (scheduleFacts) {
    const deps = await propertyFactsDeps();
    after(() => ensureHomeFacts(actor, searchId, homeId, deps));
  }
  let propertyFacts: Awaited<ReturnType<typeof readHomeFacts>> = { ok: false, code: "unavailable" };
  const factsReadStarted = new Date().getTime();
  try { propertyFacts = await readHomeFacts(actor, searchId, homeId, { scheduled: scheduleFacts, mode: "render" }); }
  catch {
    console.info(JSON.stringify({ homeId, status: "unavailable", elapsedMs: Math.max(0, new Date().getTime() - factsReadStarted), errorCode: "property_facts_read" }));
  }
  const query = await searchParams;
  const { home } = loaded;
  const { facts, can } = home;
  const [savedBrief, memberRows] = await Promise.all([readRenderBrief(searchId), listRenderMembers(searchId)]);
  const now = new Date();

  const members = memberRows.flatMap((member) =>
    isRole(member.role) ? [{ userId: member.userId, name: personName(member), role: member.role }] : [],
  );
  const realtor = realtorName(memberRows);
  const household = access.role === "buyer" || access.role === "partner";
  const site = listingSiteName(home.source);
  const openLabel = detailCopy.openOn(site ?? home.displayHost);
  const city = cityLine(facts);
  const street = facts.addressLine?.trim() || city || detailCopy.untitledHome;
  const address = formatPostalAddress(facts) || null;
  const maps = mapLinks({ point: home.mapPoint, address });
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
  const waitingOn = realtorRef(realtor, viewerIsRealtor);
  const offerView: OfferStatusView | null = offer
    ? (() => {
        const people = [...memberRows].sort((a, b) => roleRank(a.role) - roleRank(b.role));
        const buyerRow = people.find((member) => member.role === "buyer");
        const confirmedBy = confirmedByName(offer, waitingOn, session.user.id);
        return {
          pill: offerPill(offer, waitingOn, confirmedBy),
          steps: offerSteps(offer, waitingOn, confirmedBy, (iso) => (iso ? shortDate(iso, now) : null)),
          draftNote: offer.status === "draft" ? offersCopy.draftNote(draftReaderNames(people, session.user.id)) : null,
          noteBy: sentenceStart(confirmedBy),
          waitingOn,
          buyer: buyerRow ? personName(buyerRow) : "the buyer",
        };
      })()
    : null;

  // The listing's photos in the site's order, then the household's (docs/specs/listing-gallery.md).
  const slides: Slide[] = gallerySlides(listingPhotos(home), home.photos);

  // getHome scores the starter brief until the buyer saves one, as the list does.
  const brief = effectiveBrief(savedBrief);
  const fit = home.brief ? briefFit(home.brief) : null;
  const rows = home.brief ? fitRows(brief, home.brief, { ...facts, traits: home.traits }) : [];
  const extras = home.brief ? extrasHits(home.brief) : null;

  const thread = (items: readonly ThreadSource[]): ThreadItem[] =>
    items.map((item) => ({
      id: item.id,
      author: item.authorDisplayName,
      authorId: item.authorUserId,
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
      viewerIsRealtor={viewerIsRealtor}
      hasRealtor={memberRows.some((member) => member.role === "realtor")}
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
          sourceUrl={home.sourceUrl}
          slides={slides}
          canManage={can.editFacts}
          canRemove={canRemove}
          openLabel={openLabel}
          openHref={home.canonicalUrl}
          address={address}
        />

        <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-4 lg:mx-0 lg:mt-7 lg:max-w-none lg:flex-row lg:flex-wrap lg:items-start lg:gap-8 lg:px-0 lg:pt-0">
          <div className="flex min-w-0 flex-col gap-4 lg:flex-[999_1_560px] lg:gap-5">
            {query.error ? <Notice tone="error">{errorMessage(query.error)}</Notice> : null}

            <div className="flex flex-col">
              <div className="order-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
                <StatusPill status={facts.status} variant="tinted" />
                <span>
                  {detailCopy.addedOn(
                    home.added.userId === session.user.id ? "you" : home.added.name,
                    shortDate(home.added.createdAt, now),
                    home.added.formerMember,
                  )}
                </span>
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
              {maps ? <MapViewLinks links={maps} id="map-phone" className="order-7 mt-2 lg:hidden" /> : null}
            </div>

            <div className="contents lg:grid lg:grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] lg:items-start lg:gap-5">
              <VerdictCard
                rows={verdictRows({
                  members,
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

            <JurisdictionsCard value={home.jurisdictions} includeSchools={!propertyFacts.ok} />
            <FactsCard
              rows={factRows(facts, home.traits)}
              editHref={editHref}
              readFrom={site ? detailCopy.readFrom(site, shortDate(home.added.createdAt, now)) : null}
            />

            {propertyFacts.ok ? <PropertyFactsPanel value={propertyFacts.value} searchId={searchId} homeId={homeId} /> : null}

            <Conversation
              comments={thread(home.comments)}
              notes={home.householdNotes ? thread(home.householdNotes) : undefined}
            />

            {offer && offerView ? <OfferStatusCard offer={offer} view={offerView} can={can} household={household} street={street} /> : null}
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
              {maps ? <MapViewLinks links={maps} id="map-desktop" className="mt-2" /> : null}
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
