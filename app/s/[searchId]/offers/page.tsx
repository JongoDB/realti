import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { HoldMenu } from "@/app/hold-menu";
import { acknowledgeDisclaimer, notAnOfferDisclaimer } from "@/lib/copy";
import { formatMoney } from "@/lib/money";
import { listSearchOffers } from "@/lib/offers/read";

export const dynamic = "force-dynamic";

export default async function OffersPage({
  params,
}: {
  params: Promise<{ searchId: string }>;
  searchParams?: Promise<{ error?: string }>;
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
  if (access.role === "family") notFound();
  const listed = await listSearchOffers(session.user.id, searchId);
  if (!listed.ok) notFound();

  return (
    <main className="legacy mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1 data-guide="offers">Offers</h1>
      {listed.offers.length === 0 ? (
        <section className="sheet offer-help">
          {access.role === "realtor" ? (
            <>
              <p>A sent request from the buyer shows up here.</p>
              <p>{acknowledgeDisclaimer}</p>
            </>
          ) : (
            <>
              <p>Ask from a home when you want your realtor to write an offer.</p>
              <ol>
                <li>Open the home.</li>
                <li>Press Save offer.</li>
                <li>Press Send to realtor.</li>
              </ol>
              <p>{notAnOfferDisclaimer}</p>
            </>
          )}
        </section>
      ) : null}
      <ul className="flex flex-col gap-3">
        {listed.offers.map((offer) => (
          <HoldMenu
            key={offer.id}
            as="li"
            className="home flex flex-col gap-1"
            label="Offer actions"
            actions={[{ label: "Open home", href: `/s/${searchId}/homes/${offer.homeId}` }]}
          >
            <a href={`/s/${searchId}/homes/${offer.homeId}`}>{offer.homeLabel}</a>
            <p className="status-pill">{offer.status}</p>
            <p className="price">{formatMoney(offer.offerPriceCents)}</p>
            {offer.note ? <p>{offer.note}</p> : null}
            {offer.ackNote ? <p>{offer.ackNote}</p> : null}
            <p className="hint">{notAnOfferDisclaimer}</p>
          </HoldMenu>
        ))}
      </ul>
    </main>
  );
}
