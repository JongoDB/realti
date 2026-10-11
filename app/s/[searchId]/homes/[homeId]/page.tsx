import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { duplicateHomeCopy, factsYouEntered, openListingLabel, summaryHelper } from "@/lib/copy";
import { getHome } from "@/lib/homes/commands";
import { deletePhotoAction } from "../actions";

export const dynamic = "force-dynamic";

function dollars(cents: number) {
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

export default async function HomeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams: Promise<{ duplicate?: string; error?: string }>;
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
  const facts = home.facts;
  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      {query.duplicate === "1" ? <p>{duplicateHomeCopy}</p> : null}
      {query.error ? <p>{query.error}</p> : null}
      <h1>{factsYouEntered}</h1>
      {facts.addressLine ? <p>Address {facts.addressLine}</p> : null}
      {facts.city ? <p>City {facts.city}</p> : null}
      {facts.state ? <p>State {facts.state}</p> : null}
      {facts.zip ? <p>ZIP {facts.zip}</p> : null}
      {facts.priceCents != null ? <p>Price {dollars(facts.priceCents)}</p> : null}
      {facts.beds != null ? <p>Beds {facts.beds}</p> : null}
      {facts.baths != null ? <p>Baths {facts.baths}</p> : null}
      {facts.sqft != null ? <p>Sqft {facts.sqft}</p> : null}
      {facts.lotSqft != null ? <p>Lot sqft {facts.lotSqft}</p> : null}
      {facts.hoaMonthlyCents != null ? <p>HOA monthly {dollars(facts.hoaMonthlyCents)}</p> : null}
      {facts.taxAnnualCents != null ? <p>Annual tax {dollars(facts.taxAnnualCents)}</p> : null}
      {facts.yearBuilt != null ? <p>Year built {facts.yearBuilt}</p> : null}
      {facts.daysOnMarket != null ? <p>Days on market {facts.daysOnMarket}</p> : null}
      {facts.propertyType ? <p>Property type {facts.propertyType}</p> : null}
      {facts.status ? <p>Status {facts.status}</p> : null}
      {facts.parkingSpaces != null ? <p>Parking {facts.parkingSpaces}</p> : null}
      {facts.garage != null ? <p>Garage {String(facts.garage)}</p> : null}
      <p>{summaryHelper}</p>
      {facts.summary ? <p>{facts.summary}</p> : null}
      <p>
        {home.match.overall === "fail"
          ? (home.match.criteria.find((row) => row.result === "fail")?.label ?? "")
          : home.match.overall === "unknown"
            ? "Missing facts"
            : home.match.overall === "pass"
              ? "Meets criteria"
              : "No criteria set"}
      </p>
      <ul>
        {home.match.criteria.map((row) => (
          <li key={row.criterionId}>
            {row.label} {row.result}
            {row.result === "unknown" && home.can.editFacts ? (
              <a href={`/s/${searchId}/homes/${homeId}/edit`}>Enter this to score the home</a>
            ) : null}
          </li>
        ))}
      </ul>
      {home.photos.length === 0 ? (
        <div data-placeholder="photo" />
      ) : (
        home.photos.map((photo) => (
          <div key={photo.id}>
            {/* Member-gated bytes. next/image would send the browser to the optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="" src={photo.url} />
            {photo.canDelete ? (
              <form action={deletePhotoAction}>
                <input type="hidden" name="searchId" value={searchId} />
                <input type="hidden" name="homeId" value={homeId} />
                <input type="hidden" name="photoId" value={photo.id} />
                <button type="submit">Delete</button>
              </form>
            ) : null}
          </div>
        ))
      )}
      <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
        {openListingLabel}
      </a>
      {home.can.editFacts ? <a href={`/s/${searchId}/homes/${homeId}/edit`}>Edit</a> : null}
    </main>
  );
}
