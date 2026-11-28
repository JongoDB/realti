import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, listingSiteControls } from "../../lib/db/schema";
import { getHome, listHomes, updateHome } from "../../lib/homes/commands";
import { importHomes } from "../../lib/homes/import-list";
import { loadSearchCards } from "../../app/searches/cards";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { readForMember } from "../../lib/listings/read-for-member";
import { siteOffMessage } from "../../lib/listings/site-controls";
import { createSearch } from "../../lib/searches/create-search";
import { createCriterion, listCriteria } from "../../lib/criteria/commands";
import { insertUser, resetApp } from "../helpers/db";

// docs/specs/listing-feed.md § Pre-beta mitigations (RLT-82a-1): the per-site read switch.
const budget = vi.hoisted(() => ({ reserve: vi.fn() }));
vi.mock("../../lib/rate-limits", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/rate-limits")>(),
  reserveListingRead: budget.reserve,
}));

const zillow = (n: number) => `https://www.zillow.com/homedetails/${n}-Main-St-Austin-TX-78701/${n}_zpid/`;
const redfin = "https://www.redfin.com/TX/Austin/9-Oak-St-78701/home/123456";
const page = `<html><head><title>1 Main St, Austin, TX 78701 | Zillow</title></head><body>$400,000 3 bd 2 ba</body></html>`;

async function setDisplay(site: "zillow" | "redfin" | "realtor", on: boolean) {
  await getDb().update(listingSiteControls).set({ displayEnabled: on, revision: sql`${listingSiteControls.revision} + 1`, updatedAt: new Date() })
    .where(eq(listingSiteControls.siteKey, site));
}
const zillowPhoto = (n: number) => `https://photos.zillowstatic.com/fp/c0ffee${"0".repeat(18)}${n.toString(16).padStart(8, "0")}-cc_ft_1536.jpg`;

async function setRead(site: "zillow" | "redfin" | "realtor", on: boolean) {
  await getDb().update(listingSiteControls).set({ readEnabled: on, revision: sql`${listingSiteControls.revision} + 1`, updatedAt: new Date() })
    .where(eq(listingSiteControls.siteKey, site));
}

describe("docs/specs/listing-feed.md", () => {
  let member: { userId: string };
  let searchId: string;
  beforeEach(async () => {
    await resetApp();
    member = { userId: (await insertUser("site-switch@example.com")).id };
    const search = await createSearch(member.userId, "Switch");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    budget.reserve.mockReset().mockResolvedValue({ ok: true });
  });
  afterEach(async () => {
    for (const site of ["zillow", "redfin", "realtor"] as const) { await setRead(site, true); await setDisplay(site, true); }
  });

  it("Disabled site makes no request; uncovered candidates retain CI admission", async () => {
    // The migration seeds all three sites enabled, so applying it changes nothing.
    const seeded = await getDb().select().from(listingSiteControls);
    expect(seeded.map(row => [row.siteKey, row.readEnabled, row.displayEnabled]).sort()).toEqual([
      ["realtor", true, true], ["redfin", true, true], ["zillow", true, true],
    ]);

    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>(async () => new Response(page, { status: 200, headers: { "content-type": "text/html" } }));
    const off = await readForMember(member, { kind: "listing", url: zillow(1) }, transport);
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled(); // a policy denial costs no read unit
    // The address still comes from the link, with the site-off notice; nothing from the page.
    expect(off).toMatchObject({ ok: true, fetched: true, notice: siteOffMessage("zillow", true), facts: { addressLine: "1 Main St", city: "Austin" }, photoUrls: [], imageUrl: null });

    // Another site keeps the usual admission: one reserved unit, one request.
    await readForMember(member, { kind: "listing", url: redfin }, transport);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("a container read on a disabled site makes no request", async () => {
    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>();
    expect(await readForMember(member, { kind: "container", url: "https://www.zillow.com/homes/Austin-TX_rb/" }, transport)).toEqual({ ok: false, reason: "site_off" });
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it("a site switched off during the read discards the page", async () => {
    const transport = vi.fn<typeof fetch>(async () => {
      await setRead("zillow", false);
      return new Response(page, { status: 200, headers: { "content-type": "text/html" } });
    });
    const read = await readForMember(member, { kind: "listing", url: zillow(1) }, transport);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(read).toMatchObject({ ok: true, fetched: true, notice: siteOffMessage("zillow", true), photoUrls: [] });
    expect(read).not.toHaveProperty("facts.priceCents");
  });

  it("fails closed when the control is missing or cannot be read", async () => {
    await getDb().delete(listingSiteControls).where(eq(listingSiteControls.siteKey, "zillow"));
    try {
      const transport = vi.fn<typeof fetch>();
      expect(await readForMember(member, { kind: "listing", url: zillow(1) }, transport)).toMatchObject({ ok: true, notice: siteOffMessage("zillow", true) });
      expect(transport).not.toHaveBeenCalled();
    } finally {
      await getDb().insert(listingSiteControls).values({ siteKey: "zillow", readEnabled: true, displayEnabled: true }).onConflictDoNothing();
    }
  });

  it("backfill leaves a disabled site's homes as candidates and does not count them as tried", async () => {
    await setRead("zillow", false);
    const imported = await importHomes(member.userId, searchId, zillow(5), vi.fn<typeof fetch>());
    expect(imported).toMatchObject({ ok: true, added: 1 });
    const [home] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    const transport = vi.fn<typeof fetch>();
    expect(await refreshListingPhotos(member.userId, searchId, home.id, transport)).toEqual({ ok: true, found: false, attempted: false });
    expect(transport).not.toHaveBeenCalled();
    const [after] = await getDb().select({ photos: homes.listingPhotoUrls }).from(homes).where(eq(homes.id, home.id));
    expect(after.photos).toBeNull();
  });

  it("a bulk import skips reading the disabled site without stopping the other sites", async () => {
    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>(async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }));
    const result = await importHomes(member.userId, searchId, `${zillow(7)}\n${redfin}`, transport);
    expect(result).toMatchObject({ ok: true, added: 2 });
    expect(result).not.toHaveProperty("limit");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
  });

  it("Display-off hides the site's listing photos everywhere and keeps household uploads", async () => {
    await importHomes(member.userId, searchId, `${zillow(11)}\n${redfin}`, vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const saved = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    const z = saved.find(row => row.source === "zillow")!;
    await getDb().update(homes).set({ imageUrl: zillowPhoto(1), listingPhotoUrls: [zillowPhoto(1), zillowPhoto(2)] }).where(eq(homes.id, z.id));

    const shown = await getHome(member.userId, searchId, z.id);
    if (!shown.ok) throw new Error(shown.code);
    expect(shown.home.imageUrl).toBe(zillowPhoto(1));
    expect(shown.home.listingPhotoUrls).toHaveLength(2);

    await setDisplay("zillow", false);
    const hidden = await getHome(member.userId, searchId, z.id);
    if (!hidden.ok) throw new Error(hidden.code);
    expect(hidden.home.imageUrl).toBeNull();
    expect(hidden.home.listingPhotoUrls).toEqual([]);
    const list = await listHomes(member.userId, searchId);
    if (!list.ok) throw new Error(list.code);
    const card = list.homes.find(home => home.id === z.id)!;
    expect(card.imageUrl).toBeNull();
    expect(card.listingPhotoUrls).toEqual([]);
    const [switcher] = await loadSearchCards([{ searchId, name: "Switch", role: "buyer" }], member.userId);
    expect(switcher.home?.imageUrl ?? null).toBeNull();
    // The stored URLs stay, so switching display back on restores them.
    const [kept] = await getDb().select({ photos: homes.listingPhotoUrls }).from(homes).where(eq(homes.id, z.id));
    expect(kept.photos).toHaveLength(2);
    await setDisplay("zillow", true);
    const back = await getHome(member.userId, searchId, z.id);
    expect(back.ok && back.home.listingPhotoUrls).toHaveLength(2);
  });

  it("an unreadable or missing display control hides that site's photos", async () => {
    await importHomes(member.userId, searchId, zillow(12), vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const [z] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    await getDb().update(homes).set({ imageUrl: zillowPhoto(3), listingPhotoUrls: [zillowPhoto(3)] }).where(eq(homes.id, z.id));
    await getDb().delete(listingSiteControls).where(eq(listingSiteControls.siteKey, "zillow"));
    try {
      const hidden = await getHome(member.userId, searchId, z.id);
      expect(hidden.ok && [hidden.home.imageUrl, hidden.home.listingPhotoUrls]).toEqual([null, []]);
    } finally {
      await getDb().insert(listingSiteControls).values({ siteKey: "zillow", readEnabled: true, displayEnabled: true }).onConflictDoNothing();
    }
  });

  it("a fresh read of a display-off site carries no photos, and backfill skips its homes", async () => {
    await setDisplay("zillow", false);
    const dogwood = "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd-Mooresville-NC-28115/54112233_zpid/";
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "SingleFamilyResidence", address: { streetAddress: "118 Dogwood Hollow Rd", addressLocality: "Mooresville", addressRegion: "NC", postalCode: "28115" },
      offers: { "@type": "Offer", price: 450000 } })}</script><meta property="og:url" content="${dogwood}"><meta property="og:image" content="${zillowPhoto(4)}"></head><body></body></html>`;
    const transport = vi.fn<typeof fetch>(async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } }));
    const read = await readForMember(member, { kind: "listing", url: dogwood }, transport);
    expect(read).toMatchObject({ ok: true, fetched: true, matched: true, imageUrl: null, photoUrls: [] });
    // A save, here through bulk import, stores no media and leaves the gallery unread (null).
    expect(await importHomes(member.userId, searchId, dogwood, transport)).toMatchObject({ ok: true, added: 1 });
    const [z] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    // Since 82a-2b a display-off read brings in only the address, so no listing price is stored either.
    expect([z.imageUrl, z.listingPhotoUrls, z.priceCents, z.addressLine]).toEqual([null, null, null, "118 Dogwood Hollow Rd"]);
    const backfill = vi.fn<typeof fetch>();
    expect(await refreshListingPhotos(member.userId, searchId, z.id, backfill)).toEqual({ ok: true, found: false, attempted: false });
    expect(backfill).not.toHaveBeenCalled();
  });

  it("Edit facts › Read again stores no media for a display-off site and keeps what was stored", async () => {
    await importHomes(member.userId, searchId, zillow(14), vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const [z] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    await getDb().update(homes).set({ imageUrl: zillowPhoto(5), listingPhotoUrls: [zillowPhoto(5)] }).where(eq(homes.id, z.id));
    await setDisplay("zillow", false);
    const updated = await updateHome(member.userId, searchId, z.id, { beds: 4 }, { imageUrl: zillowPhoto(6), photoUrls: [zillowPhoto(6), zillowPhoto(7)] });
    expect(updated).toMatchObject({ ok: true });
    const [after] = await getDb().select({ imageUrl: homes.imageUrl, photos: homes.listingPhotoUrls, beds: homes.beds }).from(homes).where(eq(homes.id, z.id));
    expect(after).toEqual({ imageUrl: zillowPhoto(5), photos: [zillowPhoto(5)], beds: 4 });
  });

  it("Display-off hides listing-origin facts from screens and scores but keeps household entries", async () => {
    await importHomes(member.userId, searchId, zillow(21), vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const [z] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    // Price and the garage stalls came from the listing; beds were typed by the household; sqft has no origin on file.
    await getDb().update(homes).set({
      priceCents: 45000000, beds: 4, sqft: 2000, traitFacts: { garageStalls: 2, stories: 2 },
      fieldProvenance: { address_line: "user", price_cents: "listing", beds: "user", "traits.garageStalls": "listing", "traits.stories": "user" },
    }).where(eq(homes.id, z.id));
    expect(await createCriterion(member.userId, searchId, { polarity: "must_have", field: "price", operator: "lte", value: { value: 500000 } })).toMatchObject({ ok: true });

    await setDisplay("zillow", false);
    const shown = await getHome(member.userId, searchId, z.id);
    if (!shown.ok) throw new Error(shown.code);
    expect(shown.home.facts).toMatchObject({ addressLine: "21 Main St", priceCents: null, beds: 4, sqft: 2000 });
    expect(shown.home.traits).toEqual({ stories: 2 });
    expect(shown.home.match.criteria.map(row => row.result)).toEqual(["unknown"]);
    const list = await listHomes(member.userId, searchId);
    if (!list.ok) throw new Error(list.code);
    expect(list.homes[0]).toMatchObject({ priceCents: null, beds: 4 });
    const criteria = await listCriteria(member.userId, searchId);
    expect(criteria.ok && criteria.criteria[0]).toMatchObject({ pass: 0, unknown: 1 });
    // Nothing stored changes, so display on brings the price back.
    await setDisplay("zillow", true);
    const back = await getHome(member.userId, searchId, z.id);
    expect(back.ok && back.home.facts.priceCents).toBe(45000000);
  });

  it("a fresh read of a display-off site brings in only the address", async () => {
    await setDisplay("zillow", false);
    const dogwood = "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd-Mooresville-NC-28115/54112233_zpid/";
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "SingleFamilyResidence", address: { streetAddress: "118 Dogwood Hollow Rd", addressLocality: "Mooresville", addressRegion: "NC", postalCode: "28115" },
      floorSize: { value: 2000, unitCode: "FTK" }, offers: { "@type": "Offer", price: 450000 } })}</script><meta property="og:url" content="${dogwood}"></head><body></body></html>`;
    const read = await readForMember(member, { kind: "listing", url: dogwood }, vi.fn<typeof fetch>(async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } })));
    if (!read.ok || !read.fetched) throw new Error("read");
    expect(read.facts).toEqual({ addressLine: "118 Dogwood Hollow Rd", city: "Mooresville", state: "NC", zip: "28115" });
    expect(read.traits).toEqual({});
    // The Add home and Edit facts previews read "Not on file · Ask your agent" from this (Darlene, #115).
    expect(read.priceHidden).toBe(true);
  });

  it("saving Edit facts while a listing price is hidden leaves it and its origin untouched", async () => {
    await importHomes(member.userId, searchId, zillow(22), vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const [z] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    await getDb().update(homes).set({ priceCents: 45000000, fieldProvenance: { price_cents: "listing" } }).where(eq(homes.id, z.id));
    await setDisplay("zillow", false);
    // The form posts only the fields the person changed (edit-facts-form.tsx), never the hidden price.
    expect(await updateHome(member.userId, searchId, z.id, { beds: 5 })).toMatchObject({ ok: true });
    const [after] = await getDb().select({ price: homes.priceCents, beds: homes.beds, provenance: homes.fieldProvenance }).from(homes).where(eq(homes.id, z.id));
    expect(after).toEqual({ price: 45000000, beds: 5, provenance: { price_cents: "listing", beds: "user" } });
  });

  it("A hidden listing price reads Not on file · Ask your agent; an empty one still reads Price not entered", async () => {
    await importHomes(member.userId, searchId, `${zillow(31)}\n${zillow(32)}`, vi.fn<typeof fetch>(async () => new Response("", { status: 403 })));
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    const [priced, empty] = rows.sort((a, b) => (a.addressLine ?? "").localeCompare(b.addressLine ?? ""));
    await getDb().update(homes).set({ priceCents: 45000000, fieldProvenance: { price_cents: "listing" } }).where(eq(homes.id, priced.id));
    await setDisplay("zillow", false);
    const shown = await getHome(member.userId, searchId, priced.id);
    expect(shown.ok && [shown.home.facts.priceCents, shown.home.hiddenFacts]).toEqual([null, ["priceCents"]]);
    const none = await getHome(member.userId, searchId, empty.id);
    expect(none.ok && [none.home.facts.priceCents, none.home.hiddenFacts]).toEqual([null, []]);
    const list = await listHomes(member.userId, searchId);
    if (!list.ok) throw new Error(list.code);
    expect(Object.fromEntries(list.homes.map(home => [home.id, home.priceHidden]))).toEqual({ [priced.id]: true, [empty.id]: false });
  });
});
