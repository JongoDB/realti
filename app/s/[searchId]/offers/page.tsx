import { FileText } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EmptyState } from "@/components/realti/empty-state";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { firstName, offersCopy, realtorRef, shortDate } from "@/lib/copy/rest";
import { listMembers, shownName } from "@/lib/members";
import { formatMoney } from "@/lib/money";
import { listSearchOffers, type SearchOfferView } from "@/lib/offers/read";
import { confirmedByName, offerPill, offerSteps } from "@/lib/offers/status-view";
import { OfferCard, type OfferCardView } from "./offer-card";

export const dynamic = "force-dynamic";

const roleOrder: Record<string, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

function contingencyChips(offer: SearchOfferView) {
  const labels = offersCopy.contingencies;
  const chips: string[] = [];
  if (offer.inspection) chips.push(labels.inspection);
  if (offer.financing) chips.push(labels.financing);
  if (offer.appraisal) chips.push(labels.appraisal);
  if (offer.saleOfCurrentHome) chips.push(labels.saleOfCurrentHome);
  if (offer.contingencyOther) chips.push(offer.contingencyOther);
  return chips;
}

export default async function OffersPage({
  params,
}: {
  params: Promise<{ searchId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/offers`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  // Family never sees offer requests (docs/specs/family-role.md).
  if (access.role === "family") notFound();
  const viewer = access.role;
  const [listed, members] = await Promise.all([listSearchOffers(session.user.id, searchId), listMembers(searchId)]);
  if (!listed.ok) notFound();

  const people = [...members].sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9));
  const named = (member: (typeof people)[number]) => firstName(member.name, member.email);
  const buyer = people.find((member) => member.role === "buyer");
  const realtor = people.find((member) => member.role === "realtor");
  const buyerName = buyer ? named(buyer) : "the buyer";
  const waitingOn = realtorRef(realtor ? named(realtor) : null, viewer === "realtor");
  // A draft is for the buyer and the partners (docs/specs/shared-search.md § Roles).
  const draftReaders = people.filter((member) => member.role === "buyer" || member.role === "partner").map(named);
  const me = shownName(session.user.name, session.user.email);
  const now = new Date();
  const day = (iso: string | null) => (iso ? shortDate(iso, now) : null);

  const cards = listed.offers.map((offer): OfferCardView => {
    const open = offer.status === "sent" || offer.status === "acknowledged";
    const confirmedBy = confirmedByName(offer, waitingOn, { realtor: viewer === "realtor", name: me });
    const homeHref = `/s/${searchId}/homes/${offer.homeId}`;
    return {
      id: offer.id,
      homeId: offer.homeId,
      homeHref,
      street: offer.homeLabel,
      listedAt:
        offer.listPriceCents == null ? offersCopy.noListPrice : offersCopy.listedAt(formatMoney(offer.listPriceCents)),
      cover: offer.coverPhotoUrl,
      imageUrl: offer.imageUrl,
      source: offer.source,
      pill: offerPill(offer, waitingOn, confirmedBy),
      price: formatMoney(offer.offerPriceCents),
      chips: contingencyChips(offer),
      note: offer.note,
      draftNote: offer.status === "draft" ? offersCopy.draftNote(draftReaders) : null,
      steps: offerSteps(offer, waitingOn, confirmedBy, day),
      ended: offer.status === "withdrawn",
      // The home's thread is where the household and the realtor talk (spec § Offers).
      message: open
        ? { label: offersCopy.message(viewer === "realtor" ? buyerName : waitingOn.name), href: `${homeHref}#comments` }
        : null,
      // Role rules: the can table in docs/specs/shared-search.md § Offer intent state machine.
      actions:
        viewer === "buyer" && offer.status === "draft"
          ? "draft"
          : viewer === "buyer" && open
            ? "withdraw"
            : viewer === "realtor" && offer.status === "sent"
              ? "confirm"
              : "none",
      confirmNote: viewer === "realtor" && offer.status === "sent" ? offersCopy.confirmNote(buyerName) : null,
      draft:
        viewer === "buyer" && offer.status === "draft"
          ? {
              priceCents: offer.offerPriceCents,
              inspection: offer.inspection,
              financing: offer.financing,
              appraisal: offer.appraisal,
              saleOfCurrentHome: offer.saleOfCurrentHome,
              contingencyOther: offer.contingencyOther ?? "",
              note: offer.note ?? "",
            }
          : null,
    };
  });

  return (
    <main className="mx-auto w-full max-w-[1280px] lg:px-8 lg:pt-8 lg:pb-16">
      <div className="px-4 pt-2 lg:px-0 lg:pt-0">
        <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">
          {offersCopy.title}
        </h1>
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">{offersCopy.subtitle(waitingOn)}</p>
      </div>
      {cards.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={offersCopy.empty.title}
          action={
            viewer === "realtor" ? null : (
              <Button asChild variant="secondary">
                <Link href={`/s/${searchId}`}>{offersCopy.empty.toHomes}</Link>
              </Button>
            )
          }
        >
          {viewer === "realtor" ? offersCopy.empty.realtor(buyerName) : offersCopy.empty.household(waitingOn)}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3 px-4 pt-4 pb-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4 lg:px-0 lg:pt-6 lg:pb-0">
          {cards.map((card) => (
            <li key={card.id}>
              <OfferCard searchId={searchId} card={card} waitingOn={waitingOn} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
