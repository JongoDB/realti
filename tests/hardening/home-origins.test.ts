import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { saveHome, updateHome } from "../../lib/homes/commands";
import { importHomes } from "../../lib/homes/import-list";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { issueListingReceipt } from "../../lib/homes/listing-receipt";
import { parseListingUrl } from "../../lib/listings/parse-url";
import { previewListingAction, saveHomeAction } from "../../app/s/[searchId]/homes/actions";
import { e2eListingFetch, e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { requestLimitEvents } from "../../lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const canonical = (value: string) => { const p = parseListingUrl(value); if (!p.ok) throw new Error(p.code); return p.canonicalUrl; };
const url = (n: number) => `https://www.zillow.com/homedetails/${n}-Main-St-Austin-TX-78701/${n}_zpid/`;

describe("docs/specs/ci-hardening.md · RLT-32 trusted home origins", () => {
  beforeEach(async () => { await resetApp(); vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true"); });
  async function stored(id: string) { return (await getDb().select().from(homes).where(eq(homes.id, id)))[0]; }

  it("only unrevised normalized receipt values get listing; typed, forged and mismatched values remain user", async () => {
    const f = await commandFixture();
    const facts = { beds: 3, baths: 2, traits: { stories: 2, fenced: false } };
    const readReceipt = issueListingReceipt({ actorId: f.people.buyer, searchId: f.search.id, canonicalUrl: canonical(url(2)), facts }, process.env.AUTH_SECRET!);
    const saved = await saveHome(f.people.buyer, f.search.id, { url: url(2), facts: { ...facts, baths: 4 }, readReceipt, revisedFields: ["beds", "traits.fenced"] });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error(saved.code);
    expect((await stored(saved.homeId)).fieldProvenance).toEqual({ beds: "user", baths: "user", "traits.stories": "listing", "traits.fenced": "user" });
    const forged = await saveHome(f.people.buyer, f.search.id, { url: url(3), facts, readReceipt: `${readReceipt}tampered` });
    if (!forged.ok) throw new Error(forged.code);
    expect((await stored(forged.homeId)).fieldProvenance).toEqual({ beds: "user", baths: "user", "traits.stories": "user", "traits.fenced": "user" });
  });

  it("missing or expired receipts preserve typed facts without fetching or fabricated listing attribution", async () => {
    const f = await commandFixture();
    const facts = { beds: 3, traits: { stories: 2 } };
    const readReceipt = issueListingReceipt({ actorId: f.people.buyer, searchId: f.search.id, canonicalUrl: canonical(url(2)), facts }, process.env.AUTH_SECRET!, Date.now() - 86_400_001);
    const transport = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", transport);
    const saved = await saveHome(f.people.buyer, f.search.id, { url: url(2), facts, readReceipt });
    if (!saved.ok) throw new Error(saved.code);
    expect((await stored(saved.homeId)).fieldProvenance).toEqual({ beds: "user", "traits.stories": "user" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("a matched reread changes only supplied facts and origins, preserving historical unknown entries", async () => {
    const f = await commandFixture();
    await getDb().update(homes).set({ canonicalUrl: url(1), sourceUrl: url(1), beds: 4, baths: 2, traitFacts: { fenced: true }, fieldProvenance: { beds: "user", baths: "user", "traits.fenced": "listing" } }).where(eq(homes.id, f.home.id));
    const facts = { beds: 3, traits: { stories: 2 } };
    const readReceipt = issueListingReceipt({ actorId: f.people.buyer, searchId: f.search.id, canonicalUrl: url(1), facts }, process.env.AUTH_SECRET!);
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, facts, { readReceipt })).toMatchObject({ ok: true });
    const row = await stored(f.home.id);
    expect(row.beds).toBe(3); expect(row.baths).toBe(2);
    expect(row.traitFacts).toEqual({ fenced: true, stories: 2 });
    expect(row.fieldProvenance).toEqual({ beds: "listing", baths: "user", "traits.fenced": "listing", "traits.stories": "listing" });
  });

  it("bulk import attributes a server-parsed accepted URL address without a second read", async () => {
    const f = await commandFixture();
    const transport = vi.fn<typeof fetch>(async () => new Response("refused", { status: 403 }));
    expect(await importHomes(f.people.buyer, f.search.id, url(2), transport)).toMatchObject({ ok: true, added: 1, fromLink: 1 });
    const [row] = await getDb().select().from(homes).where(eq(homes.canonicalUrl, canonical(url(2))));
    expect(row.addressLine).toBe("2 Main St");
    expect(row.fieldProvenance).toMatchObject({ address_line: "listing", city: "listing", state: "listing", zip: "listing" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("photo-only backfill leaves every fact and provenance entry untouched", async () => {
    const f = await commandFixture();
    // The matched page has 3 beds, a different price and address. Household corrections
    // must survive even though the successful read supplies those facts alongside photos.
    await getDb().update(homes).set({
      source: "zillow", sourceUrl: e2eListings.read, canonicalUrl: canonical(e2eListings.read),
      beds: 4, priceCents: 25_000_000, traitFacts: { fenced: true },
      fieldProvenance: { beds: "user", price_cents: "listing", address_line: "listing", "traits.fenced": "user" },
      listingPhotoUrls: null, imageUrl: "https://photos.zillowstatic.com/fp/old-cover.jpg",
      updatedAt: new Date("2020-01-01T00:00:00Z"),
    }).where(eq(homes.id, f.home.id));
    const before = await stored(f.home.id);
    const transport = vi.fn<typeof fetch>(e2eListingFetch);
    expect(await refreshListingPhotos(f.people.buyer, f.search.id, f.home.id, transport)).toEqual({ ok: true, found: true, attempted: true });
    const after = await stored(f.home.id);
    expect(after).toEqual({
      ...before,
      imageUrl: e2eListings.readImage,
      listingPhotoUrls: [...e2eListings.readPhotos],
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("a mismatched-page preview signs only the server-parsed URL address and saving spends no second read", async () => {
    const { mailer } = await resetApp();
    const f = await commandFixture();
    await signIn("buyer@example.com", mailer);
    const transport = vi.fn<typeof fetch>(async () => new Response(`<script type="application/ld+json">${JSON.stringify({
      "@type": "SingleFamilyResidence", address: { streetAddress: "999 Foreign St", addressLocality: "Boston", addressRegion: "MA", postalCode: "02108" }, numberOfBedrooms: 9,
    })}</script>`, { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", transport);
    const preview = await previewListingAction(f.search.id, url(2));
    expect(preview).toMatchObject({ ok: true, fetched: false, readReceipt: expect.any(String) });
    const form = new FormData();
    for (const [key, value] of Object.entries({ searchId: f.search.id, url: url(2), addressLine: "2 Main St", city: "Austin", state: "TX", zip: "78701" })) form.set(key, value);
    form.set("readReceipt", "readReceipt" in preview ? String(preview.readReceipt) : "");
    const saved = await saveHomeAction(null, form);
    if (!saved?.ok) throw new Error(saved?.code);
    const row = await stored(saved.homeId);
    expect(row.addressLine).toBe("2 Main St"); expect(row.beds).toBeNull();
    expect(row.fieldProvenance).toEqual({ address_line: "listing", city: "listing", state: "listing", zip: "listing" });
    expect(await getDb().select().from(requestLimitEvents).where(eq(requestLimitEvents.scope, "listing_read"))).toHaveLength(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
