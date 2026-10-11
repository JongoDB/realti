import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { emptyHomesList, formatVoteLine, saveHomeLabel, waitingOnRealtorLabel } from "@/lib/copy";
import { listCriteria } from "@/lib/criteria/commands";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";
import { listHomes, type HomeListFilters, type HomeListItem } from "@/lib/homes/commands";

export const dynamic = "force-dynamic";

const matchOptions = [
  ["any", "Any"],
  ["pass", "Meets criteria"],
  ["fail", "Does not match"],
  ["unknown", "Missing facts"],
  ["unevaluated", "No criteria"],
] as const;

const voteOptions = [
  ["any", "Any"],
  ["yes", "Yes"],
  ["maybe", "Maybe"],
  ["no", "No"],
  ["unvoted", "Not voted"],
] as const;

const statusOptions = [
  ["any", "Any"],
  ["active", "Active"],
  ["pending", "Pending"],
  ["contingent", "Contingent"],
  ["sold", "Sold"],
  ["off_market", "Off market"],
  ["unsure", "Not sure"],
  ["not_entered", "Not entered"],
] as const;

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

function chipHref(searchId: string, current: Record<string, string>, key: string, value: string) {
  const next = new URLSearchParams(current);
  if (value === "any") next.delete(key);
  else next.set(key, value);
  const qs = next.toString();
  return qs ? `/s/${searchId}?${qs}` : `/s/${searchId}`;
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
  const current: Record<string, string> = {};
  if (parsed.ok && parsed.filters.match) current.match = parsed.filters.match;
  if (parsed.ok && parsed.filters.myVote) current.myVote = parsed.filters.myVote;
  if (parsed.ok && parsed.filters.status) current.status = parsed.filters.status;
  if (parsed.ok && parsed.filters.minBeds != null) current.minBeds = String(parsed.filters.minBeds);
  if (parsed.ok && parsed.filters.maxPriceCents != null) current.maxPriceCents = String(parsed.filters.maxPriceCents);
  const selectedMatch = current.match ?? "any";
  const selectedVote = current.myVote ?? "any";
  const selectedStatus = current.status ?? "any";

  return (
    <main className="mx-auto w-full max-w-[40rem] overflow-x-hidden">
      <h1>{search.name}</h1>
      {access.role === "realtor" ? null : (
        <a className="inline-flex min-h-11 min-w-11 items-center" href={`/s/${searchId}/homes/new`}>
          {saveHomeLabel}
        </a>
      )}
      <div className="flex flex-nowrap gap-2 overflow-x-auto">
        <span>Match</span>
        {matchOptions.map(([value, label]) => (
          <a key={`match-${value}`} href={chipHref(searchId, current, "match", value)} aria-current={selectedMatch === value}>
            {label}
          </a>
        ))}
        <span>My vote</span>
        {voteOptions.map(([value, label]) => (
          <a key={`vote-${value}`} href={chipHref(searchId, current, "myVote", value)} aria-current={selectedVote === value}>
            {label}
          </a>
        ))}
        <span>Status</span>
        {statusOptions.map(([value, label]) => (
          <a
            key={`status-${value}`}
            href={chipHref(searchId, current, "status", value)}
            aria-current={selectedStatus === value}
          >
            {label}
          </a>
        ))}
        <form className="flex shrink-0 items-center gap-2" action={`/s/${searchId}`}>
          {current.match ? <input type="hidden" name="match" value={current.match} /> : null}
          {current.myVote ? <input type="hidden" name="myVote" value={current.myVote} /> : null}
          {current.status ? <input type="hidden" name="status" value={current.status} /> : null}
          <label htmlFor="minBeds">Min beds</label>
          <input id="minBeds" name="minBeds" inputMode="decimal" defaultValue={current.minBeds ?? ""} />
          <label htmlFor="maxPriceCents">Max price</label>
          <input
            id="maxPriceCents"
            name="maxPriceCents"
            inputMode="numeric"
            defaultValue={current.maxPriceCents ?? ""}
          />
        </form>
      </div>
      {invalid ? <p>validation</p> : null}
      {summary ? <p>{summary}</p> : null}
      {!invalid && homes.length === 0 && parsed.ok && !parsed.active ? (
        <p>{emptyHomesList}</p>
      ) : (
        <ul>
          {homes.map((home) => (
              <li key={home.id}>
                <a href={`/s/${searchId}/homes/${home.id}`}>{home.city ?? home.displayHost}</a>
                {home.addressLine ? <p>{home.addressLine}</p> : null}
                {home.priceCents != null ? (
                  <p>
                    Price{" "}
                    {Math.abs(home.priceCents % 100) === 0
                      ? String(Math.trunc(home.priceCents / 100))
                      : `${Math.trunc(home.priceCents / 100)}.${String(Math.abs(home.priceCents % 100)).padStart(2, "0")}`}
                  </p>
                ) : (
                  <p>Price not entered</p>
                )}
                {home.beds != null ? <p>Beds {home.beds}</p> : null}
                {home.baths != null ? <p>Baths {home.baths}</p> : null}
                {home.sqft != null ? <p>Sqft {home.sqft}</p> : null}
                {home.status ? <p>Status {home.status}</p> : null}
                <p>{matchText(home)}</p>
                {/* React text nodes escape the apostrophe in hasn't and haven't. */}
                <p dangerouslySetInnerHTML={{ __html: formatVoteLine(home.tally) }} />
                {home.myVote === "yes" ? <p>You: Yes</p> : null}
                {home.myVote === "maybe" ? <p>You: Maybe</p> : null}
                {home.myVote === "no" ? <p>You: No</p> : null}
                {home.waitingOnRealtor ? <p>{waitingOnRealtorLabel}</p> : null}
                {home.coverPhotoUrl ? (
                  // Same-origin member route. next/image would leave this app.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img alt="" src={home.coverPhotoUrl} />
                ) : null}
              </li>
          ))}
        </ul>
      )}
    </main>
  );
}
