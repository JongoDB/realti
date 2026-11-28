import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchListingPhotosAction, previewListingAction, saveHomeAction } from "../../app/s/[searchId]/homes/actions";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { importHomes } from "../../lib/homes/import-list";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { readForMember } from "../../lib/listings/read-for-member";
import { listingLimitMessage } from "../../lib/copy/add";
import { listCopy } from "../../lib/copy/list";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const budget = vi.hoisted(() => ({ reserve: vi.fn() }));
vi.mock("../../lib/rate-limits", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/rate-limits")>(),
  reserveListingRead: budget.reserve,
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const url = (n: number) => `https://www.zillow.com/homedetails/${n}-Main-St-Austin-TX-78701/${n}_zpid/`;
const limited = { ok: false as const, code: "listing_read_rate" as const, retryAfter: 61 };

describe("docs/specs/ci-hardening.md · RLT-30 listing limits", () => {
  let actor: string;
  let searchId: string;
  beforeEach(async () => {
    const { mailer } = await resetApp();
    actor = (await insertUser("listing-limits@example.com")).id;
    const search = await createSearch(actor, "Limits");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    await signIn("listing-limits@example.com", mailer);
    budget.reserve.mockReset().mockResolvedValue({ ok: true });
    cache.revalidatePath.mockClear();
  });

  it("refuses a preview before any outbound request and keeps save usable", async () => {
    budget.reserve.mockResolvedValue(limited);
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    vi.stubGlobal("fetch", transport);
    expect(await previewListingAction(searchId, url(1))).toEqual(limited);
    expect(transport).not.toHaveBeenCalled();
    const form = new FormData();
    form.set("searchId", searchId);
    form.set("url", url(1));
    form.set("addressLine", "1 Main St");
    expect(await saveHomeAction(null, form)).toMatchObject({ ok: true });
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledWith(actor);
  });

  it("does not charge invalid links, ordinary links or unauthorized previews", async () => {
    await previewListingAction(searchId, "http://www.zillow.com/homedetails/1");
    await previewListingAction(searchId, "https://example.com/home");
    await previewListingAction("invalid-search", url(1));
    await previewListingAction(crypto.randomUUID(), url(1));
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it("uses the same authorized user budget across searches and listing sites", async () => {
    const second = await createSearch(actor, "Another search");
    if (!second.ok) throw new Error(second.code);
    budget.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(limited);
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    vi.stubGlobal("fetch", transport);
    expect(await previewListingAction(searchId, url(1))).toMatchObject({ ok: true });
    expect(await previewListingAction(second.searchId, "https://www.redfin.com/TX/Austin/2-Main-St-78701/home/2")).toEqual(limited);
    expect(budget.reserve.mock.calls).toEqual([[actor], [actor]]);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("waits for admission and charges one reservation for a redirect chain ending in a refused page", async () => {
    let admit!: (value: { ok: true }) => void;
    budget.reserve.mockImplementationOnce(() => new Promise(resolve => { admit = resolve; }));
    const transport = vi.fn<typeof fetch>(async input => {
      const href = String(input);
      return href.includes("?redirected")
        ? new Response("refused", { status: 403 })
        : new Response(null, { status: 302, headers: { location: `${url(1)}?redirected` } });
    });
    const pending = readForMember({ userId: actor }, { kind: "listing", url: url(1) }, transport);
    expect(transport).not.toHaveBeenCalled();
    // The site's read switch is checked first (RLT-82a-1), so admission is requested a tick later.
    await vi.waitFor(() => expect(budget.reserve).toHaveBeenCalled());
    expect(transport).not.toHaveBeenCalled();
    admit({ ok: true });
    expect(await pending).toMatchObject({ ok: true, fetched: true, facts: { addressLine: "1 Main St" } });
    expect(budget.reserve).toHaveBeenCalledExactlyOnceWith(actor);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("keeps importing postal fallbacks after the first denial and returns structured partial copy", async () => {
    budget.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValue(limited);
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    const result = await importHomes(actor, searchId, [1, 2, 3, 4].map(url).join("\n"), transport);
    expect(result).toMatchObject({ ok: true, added: 4, already: 0, fromLink: 4, skipped: 0, limit: limited });
    if (!result.ok) throw new Error(result.code);
    expect(result.copy).toBe("4 added. 0 already saved. 4 from the link. The listing site did not return the page. 0 skipped. You’ve reached your listing-read limit. Try again in 2 minutes, or add the home’s facts yourself.");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(2);
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows.map(row => row.addressLine).sort()).toEqual(["1 Main St", "2 Main St", "3 Main St", "4 Main St"]);
  });

  it("does not call a saved listing again or spend budget on duplicate pasted links", async () => {
    await saveHome(actor, searchId, { url: url(1) });
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    const result = await importHomes(actor, searchId, [url(1), url(1)].join("\n"), transport);
    expect(result).toMatchObject({ ok: true, added: 0, already: 1 });
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it("charges a container separately and stops before the first denied home", async () => {
    budget.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValue(limited);
    const transport = vi.fn<typeof fetch>(async () => new Response(`<a href="${url(1)}">one</a><a href="${url(2)}">two</a>`));
    const result = await importHomes(actor, searchId, "https://www.zillow.com/myzillow/favorites", transport);
    expect(result).toMatchObject({ ok: true, added: 2, fromLink: 2, unread: false, limit: limited });
    if (!result.ok) throw new Error(result.code);
    expect(result.copy).not.toContain("did not return the page");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(2);
  });

  it.each([limited, { ok: false as const, code: "limit_unavailable" as const }])("saves only fallback facts after $code without blaming the listing site", async failure => {
    budget.reserve.mockResolvedValue(failure);
    const transport = vi.fn<typeof fetch>();
    const result = await importHomes(actor, searchId, [url(1), url(2), "https://example.com/home"].join("\n"), transport);
    expect(result).toMatchObject({ ok: true, added: 3, fromLink: 2, unread: false, limit: failure });
    if (!result.ok) throw new Error(result.code);
    expect(result.copy).not.toContain("did not return the page");
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).toHaveBeenCalledTimes(1);
  });

  it.each([limited, { ok: false as const, code: "limit_unavailable" as const }])("returns an explained empty import when a container encounters $code", async failure => {
    budget.reserve.mockResolvedValue(failure);
    const transport = vi.fn<typeof fetch>();
    const result = await importHomes(actor, searchId, "https://www.zillow.com/myzillow/favorites", transport);
    expect(result).toMatchObject({ ok: true, added: 0, unread: false, limit: failure });
    if (!result.ok) throw new Error(result.code);
    expect(result.copy).not.toContain("did not return the page");
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).toHaveBeenCalledExactlyOnceWith(actor);
    expect(await getDb().select().from(homes).where(eq(homes.searchId, searchId))).toHaveLength(0);
  });

  it.each([limited, { ok: false as const, code: "limit_unavailable" as const }])("leaves a backfill candidate untouched on $code", async failure => {
    const saved = await saveHome(actor, searchId, { url: url(1), facts: { beds: 4 } });
    if (!saved.ok) throw new Error(saved.code);
    budget.reserve.mockResolvedValue(failure);
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    expect(await refreshListingPhotos(actor, searchId, saved.homeId, transport)).toEqual(failure);
    expect(transport).not.toHaveBeenCalled();
    const [row] = await getDb().select().from(homes).where(eq(homes.id, saved.homeId));
    expect(row).toMatchObject({ beds: 4, listingPhotoUrls: null, imageUrl: null });
  });

  it.each([limited, { ok: false as const, code: "limit_unavailable" as const }])("keeps successful backfill writes, counts only attempts and revalidates on $code", async failure => {
    for (const n of [1, 2, 3]) await saveHome(actor, searchId, { url: url(n) });
    budget.reserve.mockResolvedValueOnce({ ok: true }).mockResolvedValue(failure);
    const image = "https://photos.zillowstatic.com/fp/listing-limit-cover-cc_ft_960.jpg";
    const transport = vi.fn<typeof fetch>(async input => {
      const number = String(input).match(/homedetails\/(\d+)-/)?.[1];
      return new Response(`<script type="application/ld+json">${JSON.stringify({
        "@type": "SingleFamilyResidence",
        address: { streetAddress: `${number} Main St`, addressLocality: "Austin" },
        image,
      })}</script>`);
    });
    vi.stubGlobal("fetch", transport);
    expect(await fetchListingPhotosAction(searchId)).toEqual({ ok: true, found: 1, tried: 1, limit: failure });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(2);
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows.filter(row => row.listingPhotoUrls !== null)).toHaveLength(1);
    expect(rows.filter(row => row.listingPhotoUrls === null)).toHaveLength(2);
    expect(rows.find(row => row.imageUrl !== null)?.listingPhotoUrls).toEqual([image]);
    const copy = listCopy.photos.found(1, 1, failure);
    expect(copy).toContain("Found photos for 1 home.");
    expect(copy).toContain(failure.code === "listing_read_rate"
      ? "Try again in 2 minutes, or add the home’s facts yourself."
      : "We couldn’t check the limit. Try again in a few minutes.");
  });

  it.each([[0, 1], [1, 1], [60, 1], [61, 2], [3601, 61]])("rounds %i retry seconds up to %i minutes with a one-minute minimum", (retryAfter, minutes) => {
    expect(listingLimitMessage({ code: "listing_read_rate", retryAfter })).toBe(`You’ve reached your listing-read limit. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}, or add the home’s facts yourself.`);
  });
});
