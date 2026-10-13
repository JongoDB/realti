import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { addHomeLabel } from "@/lib/copy";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";
import { listHomes, normalizeFilters, type HomeListFilters } from "@/lib/homes/commands";
import { dollarsToCents, filterView } from "@/lib/homes/filter-list";
import { HomeBrowser } from "./home-browser";

export const dynamic = "force-dynamic";

function one(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function narrows(value: string, idle: string) {
  return Boolean(value) && value !== idle;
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
  const maxPrice = one(searchParams.maxPrice);
  const minBaths = one(searchParams.minBaths);
  const q = one(searchParams.q).trim();
  const group = one(searchParams.group);
  const addedBy = one(searchParams.addedBy);
  const propertyType = one(searchParams.propertyType);
  const site = one(searchParams.site);
  const addedFrom = one(searchParams.addedFrom);
  const addedThrough = one(searchParams.addedThrough);
  if (match) filters.match = match;
  if (myVote) filters.myVote = myVote;
  if (status) filters.status = status;
  if (group) filters.group = group;
  if (addedBy) filters.addedBy = addedBy;
  if (propertyType) filters.propertyType = propertyType;
  if (site) filters.site = site;
  if (addedFrom) filters.addedFrom = addedFrom;
  if (addedThrough) filters.addedThrough = addedThrough;
  if (q) {
    if (q.length > 200) return { ok: false, code: "validation" };
    filters.q = q;
  }
  if (minBeds) {
    if (!/^\d+(\.\d+)?$/.test(minBeds)) return { ok: false, code: "validation" };
    filters.minBeds = Number(minBeds);
  }
  if (minBaths) {
    if (!/^\d+(\.\d+)?$/.test(minBaths)) return { ok: false, code: "validation" };
    filters.minBaths = Number(minBaths);
  }
  if (maxPrice) {
    const cents = dollarsToCents(maxPrice);
    if (cents == null) return { ok: false, code: "validation" };
    filters.maxPriceCents = cents;
  } else if (maxPriceCents) {
    if (!/^\d+$/.test(maxPriceCents)) return { ok: false, code: "validation" };
    filters.maxPriceCents = Number(maxPriceCents);
  }
  const active = Boolean(
    narrows(match, "any") ||
      narrows(myVote, "any") ||
      narrows(status, "any") ||
      narrows(addedBy, "any") ||
      narrows(propertyType, "any") ||
      narrows(site, "any") ||
      q ||
      minBeds ||
      minBaths ||
      maxPrice ||
      maxPriceCents ||
      addedFrom ||
      addedThrough,
  );
  return { ok: true, filters, active };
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
  const listed = await listHomes(session.user.id, searchId);
  if (!listed.ok) notFound();
  const draft = readFilters(query);
  const normalized = draft.ok ? normalizeFilters(draft.filters) : draft;
  const invalid = !normalized.ok;
  const initial = filterView(normalized.ok ? normalized.filters : {}, {
    maxPrice: one(query.maxPrice),
    minBeds: one(query.minBeds),
    minBaths: one(query.minBaths),
  });
  const listNote = one(query.list);

  return (
    <main className="legacy mx-auto w-full max-w-[40rem] shrink-0 overflow-x-hidden">
      <h1>{search.name}</h1>
      <a className="action add-home" data-guide="add-home" href={`/s/${searchId}/homes/new`}>
        {addHomeLabel}
      </a>
      {listNote ? <p>{listNote}</p> : null}
      {invalid ? <p className="error">validation</p> : null}
      <HomeBrowser
        searchId={searchId}
        homes={listed.homes}
        savers={listed.savers}
        initial={initial}
        invalidStart={invalid}
      />
    </main>
  );
}
