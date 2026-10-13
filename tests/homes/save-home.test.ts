import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { deleteHomeAction, saveHomeAction } from "../../app/s/[searchId]/homes/actions";
import EditHomePage from "../../app/s/[searchId]/homes/[homeId]/edit/page";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import AddHomePage from "../../app/s/[searchId]/homes/new/page";
import { ListingUrlField } from "../../app/s/[searchId]/homes/new/url-field";
import SearchPage from "../../app/s/[searchId]/page";
import { POST as photoToken } from "../../app/api/photos/token/route";
import {
  duplicateHomeCopy,
  factsYouEntered,
  homeStaysCopy,
  listingUrlHelper,
  addHomeLabel,
  pasteLinksLabel,
  pastedLinkLabel,
  photoHelper,
  removeHomeLabel,
  saveHomeLabel,
  summaryHelper,
  waitingOnRealtorLabel,
} from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photoUploads, photos } from "../../lib/db/schema";
import {
  deleteHome,
  getHome,
  homeInsertAttemptsForTests,
  listHomes,
  resetHomeInsertAttemptsForTests,
  saveHome,
  setBeforeHomeInsertForTests,
  updateHome,
  type HomeFactsInput,
} from "../../lib/homes/commands";
import { listCopy } from "../../lib/copy/list";
import { mapDecimal, mapInt8 } from "../../lib/homes/dto";
import { createMemoryBlobStore, setBlobStoreForTests, type MemoryBlobStore } from "../../lib/photos/blob-store";
import {
  completePhoto,
  deletePhoto,
  photoPositionAttemptsForTests,
  preparePhoto,
  resetPhotoPositionAttemptsForTests,
  setBeforePhotoInsertForTests,
} from "../../lib/photos/complete";
import { createSearch } from "../../lib/searches/create-search";
import { countHomes } from "../../lib/searches/counts";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

const zpidLower =
  "https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/?utm_source=ios";
const zpidUpper = "https://www.zillow.com/homedetails/215-Valley-St/15067794_ZPID/";

async function pngBytes() {
  return sharp({
    create: { width: 2, height: 2, channels: 3, background: { r: 200, g: 10, b: 10 } },
  })
    .png()
    .toBuffer();
}

async function jpegWithExif() {
  return sharp({
    create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .withMetadata({ exif: { IFD0: { ImageDescription: "GPS_SECRET_EXIF" } } })
    .toBuffer();
}

describe("docs/specs/shared-search.md", () => {
  let buyerId: string;
  let partnerId: string;
  let otherPartnerId: string;
  let realtorId: string;
  let strangerId: string;
  let searchId: string;
  let store: MemoryBlobStore;

  beforeEach(async () => {
    await resetApp();
    setBeforeHomeInsertForTests(null);
    resetHomeInsertAttemptsForTests();
    setBeforePhotoInsertForTests(null);
    resetPhotoPositionAttemptsForTests();
    store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const otherPartner = await insertUser("partner2@example.com");
    const realtor = await insertUser("realtor@example.com");
    const stranger = await insertUser("stranger@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    otherPartnerId = otherPartner.id;
    realtorId = realtor.id;
    strangerId = stranger.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: otherPartnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
    ]);
  });

  async function savedHome(url = "https://example.com/listing/42", facts?: HomeFactsInput) {
    const saved = await saveHome(buyerId, searchId, { url, facts });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error("save");
    return saved.homeId;
  }

  it("keeps null facts null and maps int8 money to numbers", async () => {
    expect(mapInt8("10000000000")).toBe(10000000000);
    expect(typeof mapInt8("10000000000")).toBe("number");
    expect(mapInt8(null)).toBeNull();
    expect(mapDecimal("2.5")).toBe(2.5);
    expect(typeof mapDecimal("2.5")).toBe("number");

    const homeId = await savedHome("https://example.com/listing/42", {
      priceCents: 90000000,
      hoaMonthlyCents: 10000000000,
      taxAnnualCents: 0,
      baths: 2.5,
      beds: 0,
      garage: false,
      daysOnMarket: 0,
    });
    const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
    expect(row?.addressLine).toBeNull();
    expect(row?.city).toBeNull();
    expect(row?.state).toBeNull();
    expect(row?.zip).toBeNull();
    expect(row?.sqft).toBeNull();
    expect(row?.lotSqft).toBeNull();
    expect(row?.yearBuilt).toBeNull();
    expect(row?.propertyType).toBeNull();
    expect(row?.status).toBeNull();
    expect(row?.parkingSpaces).toBeNull();
    expect(row?.summary).toBeNull();
    expect(row?.garage).toBe(false);
    expect(row?.beds).not.toBe(false);
    expect(row?.city).not.toBe("");
    expect(row?.priceCents).not.toBe(0);

    const loaded = await getHome(buyerId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.attribution).toBeNull();
    expect(loaded.home.facts.priceCents).toBe(90000000);
    expect(typeof loaded.home.facts.priceCents).toBe("number");
    expect(loaded.home.facts.hoaMonthlyCents).toBe(10000000000);
    expect(typeof loaded.home.facts.hoaMonthlyCents).toBe("number");
    expect(loaded.home.facts.taxAnnualCents).toBe(0);
    expect(typeof loaded.home.facts.taxAnnualCents).toBe("number");
    expect(loaded.home.facts.baths).toBe(2.5);
    expect(typeof loaded.home.facts.baths).toBe("number");
    expect(loaded.home.facts.addressLine).toBeNull();
    expect(loaded.home.facts.summary).toBeNull();
    expect(loaded.home.facts.garage).toBe(false);
    expect(mapInt8(row?.hoaMonthlyCents ?? null)).toBe(10000000000);
    expect(typeof mapInt8(row?.hoaMonthlyCents ?? null)).toBe("number");
    expect(loaded.home.can).toMatchObject({
      createOffer: true,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    const partnerLoaded = await getHome(partnerId, searchId, homeId);
    expect(partnerLoaded.ok).toBe(true);
    if (!partnerLoaded.ok) return;
    expect(partnerLoaded.home.can.createOffer).toBe(false);
    expect(partnerLoaded.home.can.editOffer).toBe(false);
    expect(partnerLoaded.home.can.acknowledgeOffer).toBe(false);
    const realtorLoaded = await getHome(realtorId, searchId, homeId);
    expect(realtorLoaded.ok).toBe(true);
    if (!realtorLoaded.ok) return;
    expect(realtorLoaded.home.can.createOffer).toBe(false);
    expect(realtorLoaded.home.can.acknowledgeOffer).toBe(false);
    expect(loaded.home.provenance).toEqual({
      price_cents: "user",
      hoa_monthly_cents: "user",
      tax_annual_cents: "user",
      baths: "user",
      beds: "user",
      garage: "user",
      days_on_market: "user",
    });
    expect(JSON.stringify(loaded.home.provenance)).not.toContain("feed");
    expect(row?.fieldProvenance).not.toHaveProperty("feed");
  });

  it("writes provenance user on a non-null patch and drops the key when a fact is cleared", async () => {
    const homeId = await savedHome("https://example.com/listing/prov", { city: "Oakland", priceCents: 100 });
    const patched = await updateHome(partnerId, searchId, homeId, { beds: 3, city: null });
    expect(patched).toEqual({ ok: true, homeId });
    const loaded = await getHome(partnerId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBeNull();
    expect(loaded.home.facts.beds).toBe(3);
    expect(loaded.home.facts.priceCents).toBe(100);
    expect(loaded.home.provenance).toEqual({ price_cents: "user", beds: "user" });
    expect(JSON.stringify(loaded.home.provenance)).not.toContain("feed");
  });

  it("does not overwrite facts when the same zpid is saved with a different canonical path", async () => {
    const first = await saveHome(buyerId, searchId, { url: zpidLower, facts: { city: "Keep" } });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = await saveHome(partnerId, searchId, { url: zpidUpper, facts: { city: "Overwrite", beds: 4 } });
    expect(second).toEqual({ ok: false, code: "duplicate_home", homeId: first.homeId });
    const loaded = await getHome(buyerId, searchId, first.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Keep");
    expect(loaded.home.facts.beds).toBeNull();
    expect(loaded.home.sourceListingId).toBe("15067794");
    expect(loaded.home.canonicalUrl).toBe(
      "https://zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid",
    );
    expect(loaded.home.sourceUrl).toBe(zpidLower);
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows).toHaveLength(1);
  });

  it("returns duplicate_home for a canonical_url unique race without writing the submitted facts", async () => {
    setBeforeHomeInsertForTests(async (tx) => {
      await tx.execute(sql`
        insert into homes (
          search_id, source, source_listing_id, source_url, canonical_url, city, field_provenance, saved_by_user_id
        ) values (
          ${searchId}, 'other', null, 'https://example.com/listing/race', 'https://example.com/listing/race',
          'Winner', ${JSON.stringify({ city: "user" })}::jsonb, ${buyerId}
        )
      `);
    });
    resetHomeInsertAttemptsForTests();
    const raced = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/race?utm_source=ios",
      facts: { city: "Loser" },
    });
    expect(homeInsertAttemptsForTests()).toBe(1);
    expect(raced).toEqual({ ok: false, code: "duplicate_home", homeId: expect.any(String) });
    if (raced.ok || raced.code !== "duplicate_home") {
      throw new Error(`expected duplicate_home, got ${JSON.stringify(raced)}`);
    }
    const loaded = await getHome(buyerId, searchId, raced.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Winner");
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows).toHaveLength(1);
  });

  it("returns duplicate_home for a homes_source_listing_uidx race", async () => {
    setBeforeHomeInsertForTests(async (tx) => {
      await tx.execute(sql`
        insert into homes (
          search_id, source, source_listing_id, source_url, canonical_url, city, field_provenance, saved_by_user_id
        ) values (
          ${searchId}, 'zillow', '15067794',
          'https://www.zillow.com/homedetails/Other/15067794_zpid/',
          'https://zillow.com/homedetails/Other/15067794_zpid',
          'Winner', ${JSON.stringify({ city: "user" })}::jsonb, ${buyerId}
        )
      `);
    });
    resetHomeInsertAttemptsForTests();
    const raced = await saveHome(buyerId, searchId, {
      url: "https://www.zillow.com/homedetails/215-Valley-St/15067794_zpid/",
      facts: { city: "Loser" },
    });
    expect(homeInsertAttemptsForTests()).toBe(1);
    expect(raced).toEqual({ ok: false, code: "duplicate_home", homeId: expect.any(String) });
    if (raced.ok || raced.code !== "duplicate_home") {
      throw new Error(`expected duplicate_home, got ${JSON.stringify(raced)}`);
    }
    const loaded = await getHome(buyerId, searchId, raced.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Winner");
    expect(loaded.home.canonicalUrl).toBe("https://zillow.com/homedetails/Other/15067794_zpid");
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows).toHaveLength(1);
  });

  it("rejects immutable URL fields on update with validation", async () => {
    const homeId = await savedHome("https://example.com/listing/edit", { city: "Stay" });
    const updated = await updateHome(buyerId, searchId, homeId, {
      city: "Changed",
      source_url: "https://evil.example/x",
      canonical_url: "https://evil.example/y",
      source: "zillow",
      source_listing_id: "1",
    });
    expect(updated).toEqual({ ok: false, code: "validation" });
    const loaded = await getHome(buyerId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Stay");
    expect(loaded.home.sourceUrl).toBe("https://example.com/listing/edit");
    expect(loaded.home.source).toBe("other");
    expect(loaded.home.sourceListingId).toBeNull();
  });

  it("lets a realtor save a home and keeps edit closed", async () => {
    const realtorSaved = await saveHome(realtorId, searchId, { url: "https://example.com/listing/no" });
    expect(realtorSaved.ok).toBe(true);
    expect(await saveHome(null, searchId, { url: "https://example.com/listing/no" })).toEqual({
      ok: false,
      code: "unauthenticated",
    });
    expect(await saveHome(strangerId, searchId, { url: "https://example.com/listing/no" })).toEqual({
      ok: false,
      code: "not_found",
    });
    const saved = await saveHome(partnerId, searchId, { url: "https://example.com/listing/yes", facts: { city: "Yes" } });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const loaded = await getHome(partnerId, searchId, saved.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Yes");
    expect(await updateHome(realtorId, searchId, saved.homeId, { city: "No" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(loaded.home.facts.city).toBe("Yes");
  });

  it("returns home_cap at 200 homes", async () => {
    for (let i = 0; i < 199; i += 1) {
      await getDb().insert(homes).values({
        searchId,
        source: "other",
        sourceUrl: `https://example.com/cap/${i}`,
        canonicalUrl: `https://example.com/cap/${i}`,
        fieldProvenance: {},
        savedByUserId: buyerId,
      });
    }
    const twoHundredth = await saveHome(buyerId, searchId, { url: "https://example.com/cap/199" });
    expect(twoHundredth.ok).toBe(true);
    const over = await saveHome(partnerId, searchId, { url: "https://example.com/cap/200", facts: { city: "Nope" } });
    expect(over).toEqual({ ok: false, code: "home_cap" });
    const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    expect(rows).toHaveLength(200);
    expect(rows.some((row) => row.city === "Nope")).toBe(false);
  });

  it("returns validation instead of a database error for fact rules", async () => {
    const url = "https://example.com/listing/rules";
    const cases: HomeFactsInput[] = [
      { priceCents: 0 },
      { priceCents: 10_000_000_001 },
      { priceCents: 1.5 },
      { hoaMonthlyCents: -1 },
      { hoaMonthlyCents: 10_000_000_001 },
      { taxAnnualCents: -1 },
      { beds: 1.5 },
      { beds: 100 },
      { baths: 1.25 },
      { baths: 99.5 },
      { sqft: 0 },
      { lotSqft: 1_000_001 },
      { yearBuilt: 1699 },
      { yearBuilt: 2101 },
      { daysOnMarket: 100001 },
      { parkingSpaces: 1.2 },
      { state: "PR" },
      { zip: "9413" },
      { addressLine: "a".repeat(201) },
      { city: "a".repeat(81) },
      { summary: "a".repeat(501) },
      { propertyType: "castle" },
      { status: "coming_soon" },
    ];
    for (const facts of cases) {
      const result = await saveHome(buyerId, searchId, { url, facts });
      expect(result, JSON.stringify(facts)).toEqual({ ok: false, code: "validation" });
    }
    const homeId = await savedHome(url, {
      priceCents: 10_000_000_000,
      hoaMonthlyCents: 0,
      taxAnnualCents: 10_000_000_000,
      beds: 0,
      baths: 99,
      sqft: 1,
      lotSqft: 1_000_000,
      yearBuilt: 1700,
      daysOnMarket: 0,
      parkingSpaces: 0.5,
      state: "ca",
      zip: "94131-1234",
      propertyType: "single_family",
      status: "unsure",
      garage: false,
      summary: "a".repeat(500),
    });
    const loaded = await getHome(buyerId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.state).toBe("CA");
    expect(loaded.home.facts.priceCents).toBe(10_000_000_000);
    expect(loaded.home.facts.yearBuilt).toBe(1700);
    expect(loaded.home.facts.status).toBe("unsure");
  });

  it("is not_found across searches and when the home is not in the route search", async () => {
    const homeId = await savedHome();
    const otherBuyer = await insertUser("other@example.com");
    const other = await createSearch(otherBuyer.id, "Other");
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    expect(await getHome(buyerId, other.searchId, homeId)).toEqual({ ok: false, code: "not_found" });
    expect(await getHome(otherBuyer.id, other.searchId, homeId)).toEqual({ ok: false, code: "not_found" });
    expect(await getHome(strangerId, searchId, homeId)).toEqual({ ok: false, code: "not_found" });
    expect(await getHome(null, searchId, homeId)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await updateHome(partnerId, other.searchId, homeId, { city: "X" })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await deleteHome(realtorId, searchId, homeId)).toEqual({ ok: false, code: "forbidden" });
    const removed = await deleteHome(partnerId, searchId, homeId);
    expect(removed).toEqual({ ok: true, homeId });
    expect(await getHome(buyerId, searchId, homeId)).toEqual({ ok: false, code: "not_found" });
  });

  it("blocks delete when offer history is sent, acknowledged, or withdrawn, and not for a draft", async () => {
    const homeId = await savedHome();
    await getDb().execute(sql`
      insert into offer_intents (
        home_id, search_id, created_by_user_id, offer_price_cents,
        inspection, financing, appraisal, sale_of_current_home, status
      ) values (
        ${homeId}::uuid, ${searchId}::uuid, ${buyerId}, 100,
        false, false, false, false, 'draft'
      )
    `);
    expect(await deleteHome(buyerId, searchId, homeId)).toEqual({ ok: true, homeId });
    const again = await savedHome("https://example.com/listing/offer");
    await getDb().execute(sql`
      insert into offer_intents (
        home_id, search_id, created_by_user_id, offer_price_cents,
        inspection, financing, appraisal, sale_of_current_home, status
      ) values (
        ${again}::uuid, ${searchId}::uuid, ${buyerId}, 100,
        false, false, false, false, 'sent'
      )
    `);
    expect(await deleteHome(buyerId, searchId, again)).toEqual({ ok: false, code: "offer_history_exists" });
    expect(await deleteHome(partnerId, searchId, again)).toEqual({ ok: false, code: "offer_history_exists" });
    const still = await getHome(buyerId, searchId, again);
    expect(still.ok).toBe(true);
    await getDb().execute(sql`delete from offer_intents where home_id = ${again}::uuid`);
    await getDb().execute(sql`
      insert into offer_intents (
        home_id, search_id, created_by_user_id, offer_price_cents,
        inspection, financing, appraisal, sale_of_current_home, status
      ) values (
        ${again}::uuid, ${searchId}::uuid, ${buyerId}, 100,
        false, false, false, false, 'acknowledged'
      )
    `);
    expect(await deleteHome(buyerId, searchId, again)).toEqual({ ok: false, code: "offer_history_exists" });
    await getDb().execute(sql`update offer_intents set status = 'withdrawn' where home_id = ${again}::uuid`);
    expect(await deleteHome(buyerId, searchId, again)).toEqual({ ok: false, code: "offer_history_exists" });
  });

  it("deletes home blobs best-effort and does not restore the home when blob delete fails", async () => {
    const homeId = await savedHome();
    const png = await pngBytes();
    const prepared = await preparePhoto(buyerId, searchId, homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    await store.put(prepared.storageKey, png, "image/png");
    const completed = await completePhoto(buyerId, searchId, homeId, prepared.storageKey);
    expect(completed.ok).toBe(true);
    store.delete = async () => {
      throw new Error("blob down");
    };
    expect(await deleteHome(buyerId, searchId, homeId)).toEqual({ ok: true, homeId });
    expect(await getHome(buyerId, searchId, homeId)).toEqual({ ok: false, code: "not_found" });
    const photoRows = await getDb().select().from(photos).where(eq(photos.homeId, homeId));
    expect(photoRows).toHaveLength(0);
  });

  it("keeps only WebP bytes and assigns the next free position without replacing the cover", async () => {
    const homeId = await savedHome();
    const png = await pngBytes();
    const jpeg = await jpegWithExif();
    expect(jpeg.includes(Buffer.from("GPS_SECRET_EXIF"))).toBe(true);
    const firstPrep = await preparePhoto(partnerId, searchId, homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(firstPrep.ok).toBe(true);
    if (!firstPrep.ok) return;
    expect(firstPrep.storageKey).toBe(`homes/${homeId}/${firstPrep.uploadId}`);
    await store.put(firstPrep.storageKey, png, "image/png");
    const firstDone = await completePhoto(buyerId, searchId, homeId, firstPrep.storageKey);
    expect(firstDone.ok).toBe(true);
    if (!firstDone.ok) return;
    expect(firstDone.position).toBe(0);

    const [uploadRow] = await getDb().select().from(photoUploads).where(eq(photoUploads.id, firstPrep.uploadId));
    const [photoRow] = await getDb().select().from(photos).where(eq(photos.id, firstDone.photoId));
    expect(uploadRow?.uploadedByUserId).toBe(partnerId);
    expect(uploadRow?.completedAt).toBeInstanceOf(Date);
    expect(photoRow?.uploadedByUserId).toBe(partnerId);
    expect(photoRow?.contentType).toBe("image/webp");
    expect(photoRow?.byteSize).not.toBe(png.byteLength);
    const kept = store.objects.get(photoRow?.storageKey ?? "");
    expect(kept?.contentType).toBe("image/webp");
    expect(kept?.body.byteLength).toBe(photoRow?.byteSize);
    expect(Buffer.from(kept?.body ?? []).subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(Buffer.from(kept?.body ?? []).subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(Buffer.from(kept?.body ?? []).includes(Buffer.from("GPS_SECRET_EXIF"))).toBe(false);
    expect(store.objects.has(firstPrep.storageKey)).toBe(false);

    const secondPrep = await preparePhoto(buyerId, searchId, homeId, {
      contentType: "image/jpeg",
      byteSize: jpeg.byteLength,
    });
    expect(secondPrep.ok).toBe(true);
    if (!secondPrep.ok) return;
    await store.put(secondPrep.storageKey, jpeg, "image/jpeg");
    const secondDone = await completePhoto(buyerId, searchId, homeId, secondPrep.storageKey);
    expect(secondDone.ok).toBe(true);
    if (!secondDone.ok) return;
    expect(secondDone.position).toBe(1);
    const secondKept = store.objects.get(
      (await getDb().select().from(photos).where(eq(photos.id, secondDone.photoId)))[0]?.storageKey ?? "",
    );
    expect(secondKept?.contentType).toBe("image/webp");
    expect(Buffer.from(secondKept?.body ?? []).includes(Buffer.from("GPS_SECRET_EXIF"))).toBe(false);

    const detail = await getHome(buyerId, searchId, homeId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.home.photos.map((photo) => photo.position)).toEqual([0, 1]);
    expect(detail.home.photos.every((photo) => photo.canDelete)).toBe(true);
    const partnerView = await getHome(partnerId, searchId, homeId);
    expect(partnerView.ok).toBe(true);
    if (!partnerView.ok) return;
    expect(partnerView.home.photos.find((photo) => photo.position === 0)?.canDelete).toBe(true);
    expect(partnerView.home.photos.find((photo) => photo.position === 1)?.canDelete).toBe(false);
    const otherView = await getHome(otherPartnerId, searchId, homeId);
    expect(otherView.ok).toBe(true);
    if (!otherView.ok) return;
    expect(otherView.home.photos.every((photo) => photo.canDelete)).toBe(false);
    const realtorView = await getHome(realtorId, searchId, homeId);
    expect(realtorView.ok).toBe(true);
    if (!realtorView.ok) return;
    expect(realtorView.home.photos.every((photo) => photo.canDelete)).toBe(false);
    expect(realtorView.home.householdNotes).toBeUndefined();

    const listed = await listHomes(buyerId, searchId);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.homes[0]?.coverPhotoUrl).toBe(detail.home.photos[0]?.url);
    expect(listed.homes[0]?.coverPhotoUrl).not.toBe(detail.home.photos[1]?.url);

    expect(await deletePhoto(otherPartnerId, searchId, homeId, detail.home.photos[0]?.id ?? "")).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deletePhoto(realtorId, searchId, homeId, detail.home.photos[0]?.id ?? "")).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deletePhoto(partnerId, searchId, homeId, detail.home.photos[0]?.id ?? "")).toEqual({
      ok: true,
      photoId: detail.home.photos[0]?.id,
    });
    const [survivor] = await getDb().select().from(photos).where(eq(photos.homeId, homeId));
    expect(survivor?.position).toBe(1);
    const afterDelete = await listHomes(buyerId, searchId);
    expect(afterDelete.ok).toBe(true);
    if (!afterDelete.ok) return;
    expect(afterDelete.homes[0]?.coverPhotoUrl).toBe(detail.home.photos[1]?.url);

    const thirdPrep = await preparePhoto(buyerId, searchId, homeId, {
      contentType: "image/webp",
      byteSize: png.byteLength,
    });
    expect(thirdPrep.ok).toBe(true);
    if (!thirdPrep.ok) return;
    const webp = await sharp(png).webp().toBuffer();
    await store.put(thirdPrep.storageKey, webp, "image/webp");
    const thirdDone = await completePhoto(buyerId, searchId, homeId, thirdPrep.storageKey);
    expect(thirdDone.ok).toBe(true);
    if (!thirdDone.ok) return;
    expect(thirdDone.position).toBe(0);
    const covered = await listHomes(buyerId, searchId);
    expect(covered.ok).toBe(true);
    if (!covered.ok) return;
    const reloaded = await getHome(buyerId, searchId, homeId);
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(reloaded.home.photos.map((photo) => photo.position)).toEqual([0, 1]);
    expect(covered.homes[0]?.coverPhotoUrl).toBe(reloaded.home.photos[0]?.url);
    const [stillSurvivor] = await getDb().select().from(photos).where(eq(photos.id, survivor?.id ?? ""));
    expect(stillSurvivor?.position).toBe(1);
  });

  it("rejects photo type and size at prepare without keeping a row", async () => {
    const homeId = await savedHome();
    expect(
      await preparePhoto(buyerId, searchId, homeId, { contentType: "image/svg+xml", byteSize: 100 }),
    ).toEqual({ ok: false, code: "photo_type" });
    expect(await preparePhoto(buyerId, searchId, homeId, { contentType: "image/gif", byteSize: 100 })).toEqual({
      ok: false,
      code: "photo_type",
    });
    expect(
      await preparePhoto(buyerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 4_000_001 }),
    ).toEqual({ ok: false, code: "photo_too_large" });
    expect(await preparePhoto(buyerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 0 })).toEqual({
      ok: false,
      code: "photo_too_large",
    });
    const rows = await getDb().select().from(photoUploads).where(eq(photoUploads.homeId, homeId));
    expect(rows).toHaveLength(0);
    expect(await preparePhoto(realtorId, searchId, homeId, { contentType: "image/jpeg", byteSize: 10 })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await preparePhoto(strangerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 10 })).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("frees the slot when bytes are oversize, undecodable, or SVG", async () => {
    const homeId = await savedHome();
    const oversize = async (body: Uint8Array, type: string) => {
      const prepared = await preparePhoto(buyerId, searchId, homeId, {
        contentType: type,
        byteSize: Math.min(body.byteLength, 4_000_000),
      });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      await store.put(prepared.storageKey, body, type);
      return prepared;
    };
    const big = new Uint8Array(4_000_001);
    big.set(Buffer.from("RIFF"), 0);
    const over = await oversize(big, "image/webp");
    if (!over) return;
    expect(await completePhoto(buyerId, searchId, homeId, over.storageKey)).toEqual({
      ok: false,
      code: "photo_too_large",
    });
    expect(await getDb().select().from(photoUploads).where(eq(photoUploads.id, over.uploadId))).toHaveLength(0);
    expect(store.objects.has(over.storageKey)).toBe(false);
    expect(await getDb().select().from(photos).where(eq(photos.homeId, homeId))).toHaveLength(0);

    const junk = await oversize(Buffer.from("not-an-image"), "image/jpeg");
    if (!junk) return;
    expect(await completePhoto(buyerId, searchId, homeId, junk.storageKey)).toEqual({
      ok: false,
      code: "photo_type",
    });
    expect(await getDb().select().from(photoUploads).where(eq(photoUploads.id, junk.uploadId))).toHaveLength(0);
    expect(store.objects.has(junk.storageKey)).toBe(false);

    const svg = await oversize(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "image/png");
    if (!svg) return;
    expect(await completePhoto(buyerId, searchId, homeId, svg.storageKey)).toEqual({ ok: false, code: "photo_type" });
    expect(await getDb().select().from(photos).where(eq(photos.homeId, homeId))).toHaveLength(0);
    expect(store.objects.has(svg.storageKey)).toBe(false);

    const commented = Buffer.from(
      "<!--not a tag--><svg xmlns='http://www.w3.org/2000/svg' width='2' height='2'><rect width='2' height='2'/></svg>",
    );
    expect(commented.subarray(0, 4).toString("utf8")).not.toBe("<svg");
    const hiddenSvg = await oversize(commented, "image/png");
    if (!hiddenSvg) return;
    expect(await completePhoto(buyerId, searchId, homeId, hiddenSvg.storageKey)).toEqual({
      ok: false,
      code: "photo_type",
    });
    expect(await getDb().select().from(photoUploads).where(eq(photoUploads.id, hiddenSvg.uploadId))).toHaveLength(0);
    expect(await getDb().select().from(photos).where(eq(photos.homeId, homeId))).toHaveLength(0);
    expect(store.objects.has(hiddenSvg.storageKey)).toBe(false);
  });

  it("validates a missing blob or a bad key and forbids another partner from completing", async () => {
    const homeId = await savedHome();
    const png = await pngBytes();
    const prepared = await preparePhoto(partnerId, searchId, homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(await completePhoto(partnerId, searchId, homeId, prepared.storageKey)).toEqual({
      ok: false,
      code: "validation",
    });
    const [still] = await getDb().select().from(photoUploads).where(eq(photoUploads.id, prepared.uploadId));
    expect(still?.completedAt).toBeNull();
    await store.put(prepared.storageKey, png, "image/png");
    expect(await completePhoto(otherPartnerId, searchId, homeId, prepared.storageKey)).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await completePhoto(realtorId, searchId, homeId, prepared.storageKey)).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await completePhoto(partnerId, searchId, homeId, `homes/${homeId}/${prepared.uploadId}/extra`)).toEqual({
      ok: false,
      code: "validation",
    });
    expect(await completePhoto(partnerId, searchId, homeId, "https://example.com/photo")).toEqual({
      ok: false,
      code: "validation",
    });
    const done = await completePhoto(buyerId, searchId, homeId, prepared.storageKey);
    expect(done.ok).toBe(true);
    const [photo] = await getDb().select().from(photos).where(eq(photos.homeId, homeId));
    expect(photo?.uploadedByUserId).toBe(partnerId);
    const [finished] = await getDb().select().from(photoUploads).where(eq(photoUploads.id, prepared.uploadId));
    expect(finished?.completedAt).toBeInstanceOf(Date);
  });

  it("counts fresh in-flight uploads toward the cap and drops incomplete rows older than one hour", async () => {
    const homeId = await savedHome();
    const staleKeys: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const prepared = await preparePhoto(buyerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 10 });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      staleKeys.push(prepared.storageKey);
      await store.put(prepared.storageKey, Buffer.from("stale"), "image/jpeg");
      await getDb()
        .update(photoUploads)
        .set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) })
        .where(eq(photoUploads.id, prepared.uploadId));
    }
    const afterStale = await preparePhoto(buyerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 10 });
    expect(afterStale.ok).toBe(true);
    for (const key of staleKeys) expect(store.objects.has(key)).toBe(false);
    const fresh: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const prepared = await preparePhoto(buyerId, searchId, homeId, { contentType: "image/png", byteSize: 10 });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      fresh.push(prepared.uploadId);
    }
    expect(await preparePhoto(buyerId, searchId, homeId, { contentType: "image/png", byteSize: 10 })).toEqual({
      ok: false,
      code: "photo_cap",
    });
    const open = await getDb().select().from(photoUploads).where(eq(photoUploads.homeId, homeId));
    expect(open.filter((row) => row.completedAt == null)).toHaveLength(8);
    expect(fresh.every((id) => open.some((row) => row.id === id))).toBe(true);
  });

  it("does not mint more than 8 incomplete uploads when prepares overlap", async () => {
    const homeId = await savedHome();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        preparePhoto(buyerId, searchId, homeId, { contentType: "image/jpeg", byteSize: 10 }),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(8);
    expect(results.filter((result) => !result.ok).every((result) => result.code === "photo_cap")).toBe(true);
    const rows = await getDb().select().from(photoUploads).where(eq(photoUploads.homeId, homeId));
    expect(rows.filter((row) => row.completedAt == null)).toHaveLength(8);
  });

  it("does not insert a second ready photo when the same upload is claimed first", async () => {
    const homeId = await savedHome();
    const png = await pngBytes();
    const prepared = await preparePhoto(buyerId, searchId, homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    await store.put(prepared.storageKey, png, "image/png");
    setBeforePhotoInsertForTests(async (tx, position) => {
      await tx.execute(sql`
        update photo_uploads set completed_at = now()
        where id = ${prepared.uploadId} and completed_at is null
      `);
      await tx.execute(sql`
        insert into photos (home_id, storage_key, content_type, byte_size, position, uploaded_by_user_id)
        values (${homeId}, ${`race/${crypto.randomUUID()}`}, 'image/webp', 16, ${position}, ${buyerId})
      `);
    });
    const raced = await completePhoto(buyerId, searchId, homeId, prepared.storageKey);
    expect(raced).toEqual({ ok: false, code: "validation" });
    const ready = await getDb().select().from(photos).where(eq(photos.homeId, homeId));
    expect(ready).toHaveLength(1);
    expect(ready[0]?.storageKey.startsWith("race/")).toBe(true);
    const [upload] = await getDb().select().from(photoUploads).where(eq(photoUploads.id, prepared.uploadId));
    expect(upload?.completedAt).not.toBeNull();
    expect([...store.objects.keys()]).toEqual([prepared.storageKey]);
  });

  it("recomputes position once after a lost race and returns photo_cap when 0-7 are taken", async () => {
    const homeId = await savedHome();
    const png = await pngBytes();
    const prepared = await preparePhoto(buyerId, searchId, homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    await store.put(prepared.storageKey, png, "image/png");
    setBeforePhotoInsertForTests(async (tx, position) => {
      await tx.execute(sql`
        insert into photos (home_id, storage_key, content_type, byte_size, position, uploaded_by_user_id)
        values (${homeId}, ${`race/${crypto.randomUUID()}`}, 'image/webp', 32, ${position}, ${partnerId})
      `);
    });
    resetPhotoPositionAttemptsForTests();
    const raced = await completePhoto(buyerId, searchId, homeId, prepared.storageKey);
    expect(photoPositionAttemptsForTests()).toBe(2);
    expect(raced.ok).toBe(true);
    if (!raced.ok) return;
    expect(raced.position).toBe(1);
    const detail = await getHome(buyerId, searchId, homeId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.home.photos.map((photo) => photo.position)).toEqual([0, 1]);

    const homeTwo = await savedHome("https://example.com/listing/cap-photo");
    const prepTwo = await preparePhoto(buyerId, searchId, homeTwo, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepTwo.ok).toBe(true);
    if (!prepTwo.ok) return;
    await store.put(prepTwo.storageKey, png, "image/png");
    const keysBefore = [...store.objects.keys()];
    setBeforePhotoInsertForTests(async (tx) => {
      for (let position = 0; position <= 7; position += 1) {
        await tx.execute(sql`
          insert into photos (home_id, storage_key, content_type, byte_size, position, uploaded_by_user_id)
          values (${homeTwo}, ${`race/${crypto.randomUUID()}`}, 'image/webp', 16, ${position}, ${buyerId})
        `);
      }
    });
    const capped = await completePhoto(buyerId, searchId, homeTwo, prepTwo.storageKey);
    expect(capped).toEqual({ ok: false, code: "photo_cap" });
    const [upload] = await getDb().select().from(photoUploads).where(eq(photoUploads.id, prepTwo.uploadId));
    expect(upload?.completedAt).toBeNull();
    const ready = await getDb().select().from(photos).where(eq(photos.homeId, homeTwo));
    expect(ready.every((row) => row.storageKey.startsWith("race/"))).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual(keysBefore.sort());
  });

  it("shows home count 1 on a non-owner switcher row after the save", async () => {
    const { mailer } = await resetApp();
    setBlobStoreForTests(store);
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { userId } = await signIn("partner@example.com", mailer);
    await getDb().insert(memberships).values({ searchId: created.searchId, userId, role: "partner" });
    const saved = await saveHome(userId, created.searchId, { url: "https://example.com/listing/counted" });
    expect(saved.ok).toBe(true);
    expect(await countHomes(created.searchId)).toBe(1);
    const page = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain(`Partner 1 ${waitingOnRealtorLabel} 0`);
    expect(html).not.toContain(`Partner 0 ${waitingOnRealtorLabel}`);
  });

  it("converts form dollars to cents and does not round extra decimal places", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "Money");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const bad = new FormData();
    bad.set("searchId", created.searchId);
    bad.set("url", "https://example.com/listing/money");
    bad.set("price", "10.999");
    const badPath = await redirectPath(() => saveHomeAction(bad));
    expect(badPath).toContain("error=validation");
    expect(badPath).toContain("field=price");
    expect(await getDb().select().from(homes)).toHaveLength(0);

    const form = new FormData();
    form.set("searchId", created.searchId);
    form.set("url", "https://example.com/listing/money");
    form.set("price", "1,234.50");
    form.set("hoa", "0");
    form.set("tax", "10.9");
    form.set("city", "Oakland");
    const path = await redirectPath(() => saveHomeAction(form));
    const homeId = path.split("/").pop()?.split("?")[0];
    expect(path.startsWith(`/s/${created.searchId}/homes/`)).toBe(true);
    const loaded = await getHome(userId, created.searchId, homeId ?? "");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.priceCents).toBe(123450);
    expect(loaded.home.facts.hoaMonthlyCents).toBe(0);
    expect(loaded.home.facts.taxAnnualCents).toBe(1090);
    expect(loaded.home.facts.city).toBe("Oakland");
  });

  it("navigates to the existing home on duplicate_home and leaves its facts unchanged", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "Dup");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const first = new FormData();
    first.set("searchId", created.searchId);
    first.set("url", zpidLower);
    first.set("city", "Keep");
    const firstPath = await redirectPath(() => saveHomeAction(first));
    const homeId = firstPath.split("/").pop() ?? "";
    const second = new FormData();
    second.set("searchId", created.searchId);
    second.set("url", zpidUpper);
    second.set("city", "Overwrite");
    const secondPath = await redirectPath(() => saveHomeAction(second));
    expect(secondPath).toBe(`/s/${created.searchId}/homes/${homeId}?duplicate=1`);
    const loaded = await getHome(userId, created.searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.city).toBe("Keep");
    const page = await HomeDetailPage({
      params: Promise.resolve({ searchId: created.searchId, homeId }),
      searchParams: Promise.resolve({ duplicate: "1" }),
    });
    const html = renderToStaticMarkup(page);
    expect(html).toContain(duplicateHomeCopy);
    expect(html).toContain("Keep");
    expect(html).not.toContain("Overwrite");
  });

  it("renders add, edit, detail, and list for a phone-width column", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "Screens");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const empty = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(textContent(empty)).toContain(listCopy.empty.body);
    expect(links(empty)).toContainEqual({ name: addHomeLabel, href: `/s/${created.searchId}/homes/new` });
    expect(empty).not.toContain("How to use Realti");
    expect(empty).toContain("max-w-[1280px]");
    expect(empty).not.toContain("Import");

    const urlHtml = renderToStaticMarkup(
      ListingUrlField({
        defaultValue:
          "https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/",
      }),
    );
    expect(urlHtml).toContain("Zillow · 15067794");
    expect(urlHtml).toContain(listingUrlHelper);
    expect(urlHtml).toContain("<label");
    const httpHtml = renderToStaticMarkup(
      ListingUrlField({ defaultValue: "http://www.zillow.com/homedetails/1_zpid/" }),
    );
    expect(httpHtml).toContain("https_required");
    expect(httpHtml).not.toContain("Loading");
    expect(httpHtml).not.toContain("Fetching");

    const add = renderToStaticMarkup(
      await AddHomePage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({ error: "validation", field: "price" }),
      }),
    );
    expect(add).toContain(addHomeLabel);
    expect(add).not.toContain(saveHomeLabel);
    expect(add).toContain(listingUrlHelper);
    expect(add).toContain(summaryHelper);
    expect(add).toContain("validation");
    expect(add).toContain("min-height:44px");
    expect(add).toContain("min-width:44px");
    expect(add).toContain("max-w-[40rem]");
    expect(add).not.toContain("Import");

    const saved = await saveHome(userId, created.searchId, {
      url: zpidLower,
      facts: {
        addressLine: "215 Valley St",
        city: "Oakland",
        state: "CA",
        zip: "94601",
        priceCents: 90_000_000,
        beds: 3,
        baths: 2.5,
        sqft: 1400,
        status: "active",
        summary: "Quiet block",
      },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // docs/specs/ui-overhaul.md § Home detail: the header carries the address, status, and
    // stats, so the Facts card has no Address, City, State, ZIP, or Status rows, and the old
    // "Your summary" hint no longer reads as if it were the summary.
    const detailText = textContent(detail);
    expect(detail).not.toMatch(/class="[^"]*\blegacy\b/);
    expect(detailText).toContain(detailCopy.factsTitle);
    expect(detail).not.toContain(factsYouEntered);
    expect(detail).not.toContain(summaryHelper);
    expect(detail).not.toContain(photoHelper);
    expect(detail).not.toContain(">Address</dt>");
    expect(detail).not.toContain(">Status</dt>");
    expect(elements(detail, "h1").map((h1) => h1.text)).toEqual(["215 Valley St"]);
    expect(detailText).toContain("For sale");
    expect(detailText).toContain("Oakland, CA 94601");
    expect(buttonNames(detail)).toContain(detailCopy.copyAddress);
    expect(detailText).toContain("$900,000");
    expect(detailText).toContain("beds 3 baths 2.5 sqft 1,400");
    expect(detailText.indexOf(detailCopy.verdictTitle)).toBeLessThan(detailText.indexOf(detailCopy.factsTitle));
    expect(detail).toContain(`/s/${created.searchId}/homes/${saved.homeId}/edit`);
    expect(buttonNames(detail)).toContain(detailCopy.moreActions);
    expect(buttonNames(detail)).toContain(detailCopy.removeThisHome);
    expect(detailText.lastIndexOf(detailCopy.removeThisHome)).toBeGreaterThan(detailText.lastIndexOf(detailCopy.factsTitle));
    expect(detail).not.toContain(homeStaysCopy);
    expect(detailText).toContain("Open on Zillow");
    expect(detail).not.toContain("View on Zillow");
    expect(detail).not.toContain("Open listing");
    expect(detail).toContain('target="_blank"');
    expect(detail).toContain('rel="noopener noreferrer"');
    expect(detail).toContain(
      'href="https://zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid"',
    );
    expect(detail).not.toContain("utm_source");
    expect(detail).toContain("Oakland");
    expect(detail).toContain("Quiet block");
    expect(detail).not.toContain('data-placeholder="photo"');
    expect(detail).not.toContain("<img");
    expect(detail).not.toContain("Clear vote");
    expect(detailText).toContain(detailCopy.notesHelper("your realtor"));
    expect(detail).not.toContain("Send to realtor");
    expect(detail).not.toContain("Meets criteria");
    expect(detail).toContain("max-w-[1280px]");

    const edit = renderToStaticMarkup(
      await EditHomePage({
        params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(edit).toContain(pastedLinkLabel);
    expect(edit).toContain(zpidLower);
    expect(edit).toContain(summaryHelper);
    expect(edit).not.toContain('name="url"');
    expect(edit).toContain("max-w-[40rem]");

    const list = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(textContent(list)).not.toContain(listCopy.empty.body);
    expect(textContent(list)).toContain("215 Valley St, Oakland, CA 94601");
    expect(textContent(list)).toContain("$900,000");
    expect(textContent(list)).toContain("3 bd 2.5 ba 1,400 sqft");
    expect(list).not.toContain("Status active");
    // Remove and Copy address live in the card's More menu (tests/ui/homes-list.spec.ts).
    expect(buttonNames(list)).toContain("More actions for 215 Valley St");
    const buyerRows = await listHomes(userId, created.searchId);
    expect(buyerRows.ok && buyerRows.homes.map((home) => home.canRemove)).toEqual([true]);
    expect(textContent(list)).toContain(listCopy.card.yourTurnToVote);
    expect(list).not.toContain("No criteria set");

    const { userId: realtorSession } = await signIn("realtor-screen@example.com", mailer);
    await getDb().insert(memberships).values({
      searchId: created.searchId,
      userId: realtorSession,
      role: "realtor",
    });
    const realtorList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(realtorList).not.toContain(removeHomeLabel);
    const realtorRows = await listHomes(realtorSession, created.searchId);
    expect(realtorRows.ok && realtorRows.homes.map((home) => home.canRemove)).toEqual([false]);
    expect(textContent(realtorList)).toContain("$900,000");
    expect(textContent(realtorList)).toContain("215 Valley St");
    const realtorDetail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(realtorDetail).toContain("$900,000");
    expect(textContent(realtorDetail)).toContain("beds 3");
    expect(realtorDetail).not.toContain(`/homes/${saved.homeId}/edit`);
    expect(realtorDetail).not.toContain(removeHomeLabel);
    expect(realtorDetail).not.toContain(detailCopy.removeThisHome);
    expect(realtorDetail).not.toContain(homeStaysCopy);
    expect(realtorDetail).not.toContain("Meets criteria");
    expect(realtorDetail).not.toContain("Clear vote");
    expect(realtorDetail).not.toContain("Send to realtor");
    const realtorAdd = renderToStaticMarkup(
      await AddHomePage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(realtorAdd).toContain(addHomeLabel);
    expect(realtorAdd).toContain(pasteLinksLabel);
    expect(realtorAdd).not.toContain("Import");
    expect(realtorAdd).not.toContain("Loading");
    expect(realtorAdd).not.toContain("Fetching");
  });

  it("removes a home for the buyer and keeps one with a sent request", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer-remove@example.com", mailer);
    const created = await createSearch(userId, "Remove");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const saved = await saveHome(userId, created.searchId, { url: "https://example.com/listing/remove" });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const open = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buttonNames(open)).toContain(detailCopy.removeThisHome);
    expect(open.lastIndexOf(detailCopy.removeThisHome)).toBeGreaterThan(open.lastIndexOf("Comments"));
    const listed = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buttonNames(listed)).toContain("More actions for example.com");
    const removable = await listHomes(userId, created.searchId);
    expect(removable.ok && removable.homes.map((home) => home.canRemove)).toEqual([true]);
    const form = new FormData();
    form.set("searchId", created.searchId);
    form.set("homeId", saved.homeId);
    expect(await redirectPath(() => deleteHomeAction(form))).toBe(`/s/${created.searchId}`);
    expect(await getHome(userId, created.searchId, saved.homeId)).toEqual({ ok: false, code: "not_found" });

    const kept = await saveHome(userId, created.searchId, { url: "https://example.com/listing/kept" });
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    await getDb().execute(sql`
      insert into offer_intents (
        home_id, search_id, created_by_user_id, offer_price_cents,
        inspection, financing, appraisal, sale_of_current_home, status
      ) values (
        ${kept.homeId}::uuid, ${created.searchId}::uuid, ${userId}, 100,
        false, false, false, false, 'sent'
      )
    `);
    const blocked = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: kept.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(blocked).toContain(homeStaysCopy);
    expect(blocked.lastIndexOf(homeStaysCopy)).toBeGreaterThan(blocked.lastIndexOf("Comments"));
    expect(blocked).not.toContain(removeHomeLabel);
    expect(blocked).not.toContain(detailCopy.removeThisHome);
    const keptList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(keptList).not.toContain(removeHomeLabel);
    const keptRows = await listHomes(userId, created.searchId);
    expect(keptRows.ok && keptRows.homes.map((home) => home.canRemove)).toEqual([false]);
    const again = new FormData();
    again.set("searchId", created.searchId);
    again.set("homeId", kept.homeId);
    expect(await redirectPath(() => deleteHomeAction(again))).toBe(
      `/s/${created.searchId}/homes/${kept.homeId}?error=offer_history_exists`,
    );
    expect((await getHome(userId, created.searchId, kept.homeId)).ok).toBe(true);

    const partner = await signIn("partner-remove@example.com", mailer);
    await getDb().insert(memberships).values({
      searchId: created.searchId,
      userId: partner.userId,
      role: "partner",
    });
    const partnerHtml = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: kept.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(partnerHtml).toContain(homeStaysCopy);
    expect(partnerHtml).not.toContain(removeHomeLabel);
    expect(partnerHtml).not.toContain(detailCopy.removeThisHome);
    const partnerList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(partnerList).not.toContain(removeHomeLabel);
    expect(await redirectPath(() => deleteHomeAction(again))).toBe(
      `/s/${created.searchId}/homes/${kept.homeId}?error=offer_history_exists`,
    );

    const partnerSaved = await saveHome(partner.userId, created.searchId, {
      url: "https://example.com/listing/partner-remove",
    });
    expect(partnerSaved.ok).toBe(true);
    if (!partnerSaved.ok) return;
    const partnerOpen = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: partnerSaved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buttonNames(partnerOpen)).toContain(detailCopy.removeThisHome);
    expect(partnerOpen.lastIndexOf(detailCopy.removeThisHome)).toBeGreaterThan(partnerOpen.lastIndexOf("Comments"));
    const partnerOpenList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buttonNames(partnerOpenList)).toContain("More actions for example.com");
    const partnerRows = await listHomes(partner.userId, created.searchId);
    expect(
      partnerRows.ok && partnerRows.homes.find((home) => home.id === partnerSaved.homeId)?.canRemove,
    ).toBe(true);
    const partnerForm = new FormData();
    partnerForm.set("searchId", created.searchId);
    partnerForm.set("homeId", partnerSaved.homeId);
    expect(await redirectPath(() => deleteHomeAction(partnerForm))).toBe(`/s/${created.searchId}`);
    expect(await getHome(partner.userId, created.searchId, partnerSaved.homeId)).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("renders a delete control only when photo.canDelete is true", async () => {
    const { mailer } = await resetApp();
    setBlobStoreForTests(store);
    const buyer = await signIn("buyer-delete@example.com", mailer);
    const created = await createSearch(buyer.userId, "Delete photo");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const partner = await signIn("partner-delete@example.com", mailer);
    const other = await signIn("other-delete@example.com", mailer);
    const realtor = await signIn("realtor-delete@example.com", mailer);
    await getDb().insert(memberships).values([
      { searchId: created.searchId, userId: partner.userId, role: "partner" },
      { searchId: created.searchId, userId: other.userId, role: "partner" },
      { searchId: created.searchId, userId: realtor.userId, role: "realtor" },
    ]);
    const home = await saveHome(buyer.userId, created.searchId, { url: "https://example.com/listing/photo-ui" });
    expect(home.ok).toBe(true);
    if (!home.ok) return;
    const png = await pngBytes();
    const prepared = await preparePhoto(partner.userId, created.searchId, home.homeId, {
      contentType: "image/png",
      byteSize: png.byteLength,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    await store.put(prepared.storageKey, png, "image/png");
    const done = await completePhoto(partner.userId, created.searchId, home.homeId, prepared.storageKey);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    const renderDetail = async () =>
      renderToStaticMarkup(
        await HomeDetailPage({
          params: Promise.resolve({ searchId: created.searchId, homeId: home.homeId }),
          searchParams: Promise.resolve({}),
        }),
      );
    // Delete photo sits on each photo in the full-screen viewer, which opens in the browser
    // (tests/ui/home-detail.spec.ts). The page shows the photo to everyone, Add photos to the
    // household, and passes canDelete through from the DTO.
    const canDelete = async (userId: string) => {
      const loaded = await getHome(userId, created.searchId, home.homeId);
      if (!loaded.ok) throw new Error(loaded.code);
      return loaded.home.photos.map((photo) => [photo.id, photo.canDelete]);
    };
    expect(await canDelete(buyer.userId)).toEqual([[done.photoId, true]]);
    expect(await canDelete(other.userId)).toEqual([[done.photoId, false]]);
    expect(await canDelete(partner.userId)).toEqual([[done.photoId, true]]);
    expect(await canDelete(realtor.userId)).toEqual([[done.photoId, false]]);
    for (const [email, household] of [
      ["buyer-delete@example.com", true],
      ["other-delete@example.com", true],
      ["partner-delete@example.com", true],
      ["realtor-delete@example.com", false],
    ] as const) {
      await signIn(email, mailer);
      const html = await renderDetail();
      expect(buttonNames(html), email).toContain(detailCopy.openPhoto(1, 1));
      expect(html, email).toContain(`/api/photos/${done.photoId}`);
      expect(buttonNames(html).includes(detailCopy.addPhotos), email).toBe(household);
      expect(html, email).not.toContain(photoHelper);
      expect(html, email).not.toContain('name="photoId"');
    }
  });

  it("issues a photo token through the same preparePhoto authz and rejects a cross-origin request", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "Token");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const home = await saveHome(userId, created.searchId, { url: "https://example.com/listing/token" });
    expect(home.ok).toBe(true);
    if (!home.ok) return;
    const cross = await photoToken(
      new Request("http://localhost:3000/api/photos/token", {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        body: JSON.stringify({
          searchId: created.searchId,
          homeId: home.homeId,
          contentType: "image/png",
          byteSize: 10,
        }),
      }),
    );
    expect(cross.status).toBe(403);
    const ok = await photoToken(
      new Request("http://localhost:3000/api/photos/token", {
        method: "POST",
        headers: { origin: "http://localhost:3000", "content-type": "application/json" },
        body: JSON.stringify({
          searchId: created.searchId,
          homeId: home.homeId,
          contentType: "image/png",
          byteSize: 10,
        }),
      }),
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { ok: boolean; storageKey: string; uploadId: string };
    expect(body.ok).toBe(true);
    expect(body.storageKey).toBe(`homes/${home.homeId}/${body.uploadId}`);
  });
});
