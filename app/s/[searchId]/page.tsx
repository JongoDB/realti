import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { emptyHomesList, formatVoteLine, saveHomeLabel, waitingOnRealtorLabel } from "@/lib/copy";
import { listCriteria } from "@/lib/criteria/commands";
import { statusPhrase } from "@/lib/criteria/format";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";
import { formatAcres } from "@/lib/brief/format";
import { listHomes, type HomeListFilters, type HomeListItem } from "@/lib/homes/commands";
import { formatMoney } from "@/lib/money";
import type { Source } from "@/lib/listings/parse-url";

export const dynamic = "force-dynamic";

function one(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function readFilters(searchParams: Record<string, string | string[] | undefined>):
  | { ok: true; filters: HomeListFilters; active: boolean }
  | { ok: false; code: "validation" } {
  const filters: HomeListFilters = {};
  const match = one(searchParams.match);
  const myVote = one(searchParams.myVote);
  const status = one(searchParams.status);
  const minBeds = one(searchParams.minBeds);
  const maxPriceCents = one(searchParams.maxPriceCents);
  if (match) filters.match = match;
  if (myVote) filters.myVote = myVote;
  if (status) filters.status = status;
  if (minBeds) {
    if (!/^\d+(\.\d+)?$/.test(minBeds)) return { ok: false, code: "validation" };
    filters.minBeds = Number(minBeds);
  }
  if (maxPriceCents) {
    if (!/^\d+$/.test(maxPriceCents)) return { ok: false, code: "validation" };
    filters.maxPriceCents = Number(maxPriceCents);
  }
  return {
    ok: true,
    filters,
    active: Boolean(match || myVote || status || minBeds || maxPriceCents),
  };
}

function matchText(home: HomeListItem) {
  if (home.matchOverall === "fail") return home.firstFailLabel ?? "";
  if (home.matchOverall === "unknown") return "Missing facts";
  if (home.matchOverall === "pass") return "Meets criteria";
  return "No criteria set";
}

function portalName(source: Source, fallback: string) {
  if (source === "zillow") return "Zillow";
  if (source === "redfin") return "Redfin";
  if (source === "realtor") return "Realtor.com";
  return fallback;
}

function HomeCard({ searchId, home }: { searchId: string; home: HomeListItem }) {
  return (
    <li className="home">
      <a className="block" href={`/s/${searchId}/homes/${home.id}`}>
        {home.coverPhotoUrl ? (
          // Same-origin member route. next/image would leave this app.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="h-36 w-full object-cover" alt="" src={home.coverPhotoUrl} />
        ) : null}
        {home.priceCents != null ? (
          <p>
            Price <span className="price">{formatMoney(home.priceCents)}</span>
          </p>
        ) : (
          <p>Price not entered</p>
        )}
        <span className="mt-1 block text-lg">{home.city ?? home.displayHost}</span>
        {home.addressLine ? <p>{home.addressLine}</p> : null}
        <div className="facts">
          {home.beds != null ? <p>Beds {home.beds}</p> : null}
          {home.baths != null ? <p>Baths {home.baths}</p> : null}
          {home.sqft != null ? <p>Sqft {home.sqft}</p> : null}
          {home.lotSqft != null ? <p>{formatAcres(home.lotSqft)}</p> : null}
          {home.status ? <p>Status {statusPhrase(home.status)}</p> : null}
        </div>
        <p>{home.fitLabel ?? matchText(home)}</p>
        {home.bonusLabel ? <p>{home.bonusLabel}</p> : null}
        {home.pile === "ruled" && home.briefFailLabel ? <p>{home.briefFailLabel}</p> : null}
        {/* React text nodes escape the apostrophe in hasn't and haven't. */}
        <p dangerouslySetInnerHTML={{ __html: formatVoteLine(home.tally) }} />
        {home.myVote === "yes" ? <p>You: Yes</p> : null}
        {home.myVote === "maybe" ? <p>Maybe</p> : null}
        {home.myVote === "no" ? <p>No</p> : null}
        {home.waitingOnRealtor ? <p>{waitingOnRealtorLabel}</p> : null}
      </a>
      <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
        {`View on ${portalName(home.source, home.displayHost)}`}
      </a>
    </li>
  );
}

export default async function SearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { searchId } = await params;
  const query = await searchParams;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const paramsText = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === "string") paramsText.append(key, value);
      else if (Array.isArray(value)) for (const item of value) paramsText.append(key, item);
    }
    const qs = paramsText.toString();
    const callback = acceptedCallbackUrl(`/s/${searchId}${qs ? `?${qs}` : ""}`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [search] = await getDb().select().from(searches).where(eq(searches.id, searchId));
  if (!search) notFound();
  const parsed = readFilters(query);
  const listed = parsed.ok ? await listHomes(session.user.id, searchId, parsed.filters) : null;
  if (listed && !listed.ok && listed.code !== "validation") notFound();
  const invalid = !parsed.ok || (listed != null && !listed.ok);
  const homes = listed && listed.ok ? listed.homes : [];
  const criteria = await listCriteria(session.user.id, searchId);
  const labels = criteria.ok ? criteria.criteria.map((criterion) => criterion.label) : [];
  const summary =
    labels.length === 0
      ? null
      : labels.length <= 3
        ? labels.join(", ")
        : `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
  const piled = homes.some((home) => home.pile === "worth" || home.pile === "check" || home.pile === "ruled");
  const worth = homes.filter((home) => home.pile === "worth");
  const check = homes.filter((home) => home.pile === "check");
  const ruled = homes.filter((home) => home.pile === "ruled");

  return (
    <main className="mx-auto w-full max-w-[40rem] overflow-x-hidden">
      <h1>{search.name}</h1>
      {access.role === "realtor" ? null : (
        <a className="action mt-3" href={`/s/${searchId}/homes/new`}>
          {saveHomeLabel}
        </a>
      )}
      {invalid ? <p className="error">validation</p> : null}
      {summary ? <p>{summary}</p> : null}
      {!invalid && homes.length === 0 && parsed.ok && !parsed.active ? (
        <p>{emptyHomesList}</p>
      ) : piled ? (
        <>
          {worth.length > 0 ? (
            <section>
              <h2>Worth a look</h2>
              <ul>
                {worth.map((home) => (
                  <HomeCard key={home.id} searchId={searchId} home={home} />
                ))}
              </ul>
            </section>
          ) : null}
          {check.length > 0 ? (
            <section>
              <h2>Check these</h2>
              <ul>
                {check.map((home) => (
                  <HomeCard key={home.id} searchId={searchId} home={home} />
                ))}
              </ul>
            </section>
          ) : null}
          {ruled.length > 0 ? (
            <details>
              <summary className="flex min-h-11 items-center">Ruled out</summary>
              <ul>
                {ruled.map((home) => (
                  <HomeCard key={home.id} searchId={searchId} home={home} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : (
        <ul>
          {homes.map((home) => (
            <HomeCard key={home.id} searchId={searchId} home={home} />
          ))}
        </ul>
      )}
    </main>
  );
}
