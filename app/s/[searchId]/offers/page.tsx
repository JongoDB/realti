import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { notAnOfferDisclaimer } from "@/lib/copy";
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
  const listed = await listSearchOffers(session.user.id, searchId);
  if (!listed.ok) notFound();

  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>Offers</h1>
      {listed.offers.length === 0 ? (
        <p>Ask from a home when you want your realtor to write an offer.</p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {listed.offers.map((offer) => (
          <li key={offer.id} className="home flex flex-col gap-1">
            <a href={`/s/${searchId}/homes/${offer.homeId}`}>{offer.homeLabel}</a>
            <p>{offer.status}</p>
            <p className="price">{formatMoney(offer.offerPriceCents)}</p>
            {offer.note ? <p>{offer.note}</p> : null}
            {offer.ackNote ? <p>{offer.ackNote}</p> : null}
            <p>{notAnOfferDisclaimer}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
