import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { duplicateHomeCopy, factsYouEntered, openListingLabel, photoHelper, summaryHelper } from "@/lib/copy";
import { getHome } from "@/lib/homes/commands";

export const dynamic = "force-dynamic";

export default async function HomeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams: Promise<{ duplicate?: string }>;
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
      <h1>{factsYouEntered}</h1>
      {facts.addressLine ? <p>{facts.addressLine}</p> : null}
      {facts.city ? <p>{facts.city}</p> : null}
      {facts.state ? <p>{facts.state}</p> : null}
      {facts.zip ? <p>{facts.zip}</p> : null}
      <p>{summaryHelper}</p>
      {facts.summary ? <p>{facts.summary}</p> : null}
      <p dangerouslySetInnerHTML={{ __html: photoHelper }} />
      {home.photos.length === 0 ? (
        <div data-placeholder="photo" />
      ) : (
        home.photos.map((photo) => (
          // Member-gated bytes. next/image would send the browser to the optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img key={photo.id} alt="" src={photo.url} />
        ))
      )}
      <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
        {openListingLabel}
      </a>
      {home.can.editFacts ? <a href={`/s/${searchId}/homes/${homeId}/edit`}>Edit</a> : null}
    </main>
  );
}
