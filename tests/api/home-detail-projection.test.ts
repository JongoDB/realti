import { and, eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRoute } from "../../lib/api/v1/transport";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { homes, memberships, offerIntents, photos, propertyFactSources, searches, user, votes } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import * as propertyRead from "../../lib/property-facts/read";
import { apiFixture, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
async function read(f: Fixture, role: ApiRole = "buyer") {
  const path = "../../lib/api/v1/home-detail-read";
  const api = await import(path).catch(() => ({})) as typeof import("../../lib/api/v1/home-detail-read");
  expect(api.readHomeDetail, "99c composes an authorized explicit detail projection").toBeTypeOf("function");
  const response = await apiRoute(nextNodeRequest(f.request(role, `/${f.homeId}`)), actor => api.readHomeDetail(actor, f.searchId, f.homeId));
  const raw = await response.json();
  return { response, raw };
}
async function address(f: Fixture, street: string, county = "Synthetic county") {
  const location = { addressLine: street, city: "Philadelphia", state: "PA", zip: "19107" };
  await f.db.update(homes).set({ ...location, jurisdictionAddressKey: addressKey(location), jurisdictionState: "PA", stateFips: "42",
    countyFips: "42101", countyName: county, censusTractGeoid: "42101000100", censusTractName: "Synthetic tract", geocodeLatitude: 40, geocodeLongitude: -75,
    jurisdictionLookup: { ...newLookup(Date.now()), status: "resolved", placeStatus: "not_in_place", resolvedAt: new Date().toISOString() },
  }).where(eq(homes.id, f.homeId));
}
async function privateContent(f: Fixture) {
  expect((await addHouseholdNote(f.actors.buyer.userId, f.searchId, f.homeId, "PRIVATE_HOUSEHOLD_PROJECTION")).ok).toBe(true);
  await f.db.insert(offerIntents).values({ searchId: f.searchId, homeId: f.homeId, createdByUserId: f.actors.buyer.userId,
    status: "draft", offerPriceCents: 40_000_000, note: "PRIVATE_DRAFT_PROJECTION" });
}

describe("docs/specs/native-apps.md — role-safe passive Home detail projection", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("reprojects actual names including former people and never emits email-derived labels or raw metadata", async () => {
    const f = await apiFixture();
    await f.db.update(user).set({ name: "Beatrice Buyer" }).where(eq(user.id, f.actors.buyer.userId));
    await f.db.update(user).set({ name: null, email: "PRIVATE_AUTHOR_LOCAL@example.invalid" }).where(eq(user.id, f.actors.family.userId));
    await f.db.update(user).set({ name: null, email: "PRIVATE_FORMER_LOCAL@example.invalid" }).where(eq(user.id, f.actors.removed.userId));
    await f.db.update(homes).set({ sourceListingId: "PRIVATE_LISTING_ID", fieldProvenance: { hidden: "user" }, traitFacts: { road: "quiet" } }).where(eq(homes.id, f.homeId));
    expect((await addComment(f.actors.family.userId, f.searchId, f.homeId, "PUBLIC_COMMENT_PROJECTION")).ok).toBe(true);
    expect((await setVote(f.actors.family.userId, f.searchId, f.homeId, { vote: "yes", note: "PUBLIC_VOTE_PROJECTION" })).ok).toBe(true);
    await f.db.insert(votes).values({ homeId: f.homeId, userId: f.actors.removed.userId, vote: "no", voterRole: "family", note: "FORMER_VOTE_PROJECTION" });
    await privateContent(f);
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      const { response, raw } = await read(f, role);
      expect(response.status, role).toBe(200);
      const wire = JSON.stringify(raw);
      expect(wire).not.toMatch(/PRIVATE_AUTHOR_LOCAL|PRIVATE_FORMER_LOCAL|@example|PRIVATE_LISTING_ID|fieldProvenance|sourceListingId|offerHistory/);
      expect(raw.data.home.added.name).toBe(role === "buyer" ? "you" : "Beatrice");
      expect(raw.data.comments[0]).toMatchObject({ author: "Member", body: "PUBLIC_COMMENT_PROJECTION" });
      expect(raw.data.verdict.rows.find((row: { userId: string }) => row.userId === f.actors.removed.userId))
        .toMatchObject({ name: "Member", formerMember: true, vote: "no", note: "FORMER_VOTE_PROJECTION" });
      expect(Object.keys(raw.data.home).sort()).toEqual(["id", "source", "sourceUrl", "canonicalUrl", "displayHost", "street", "cityLine", "formattedAddress", "priceCents", "status", "stats", "added"].sort());
      if (role === "family" || role === "realtor") {
        expect(Object.hasOwn(raw.data, "householdNotes")).toBe(false);
        expect(wire).not.toMatch(/PRIVATE_HOUSEHOLD_PROJECTION|PRIVATE_DRAFT_PROJECTION/);
      } else {
        expect(wire).toMatch(/PRIVATE_HOUSEHOLD_PROJECTION/);
        expect(raw.data.offer.ackBy).toBeNull();
      }
      if (role === "family") expect(Object.hasOwn(raw.data, "offer")).toBe(false);
    }
    const path = "../../lib/api/v1/home-detail-view-schema";
    const { homeDetailResponseSchema } = await import(path);
    homeDetailResponseSchema.parse((await read(f)).raw);
  });

  it("keeps listing gallery order, cookie photo URLs and buyer-any/partner-own deletion hints", async () => {
    const f = await apiFixture();
    const listing = ["https://photos.zillowstatic.com/fp/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-p_e.jpg", "https://photos.zillowstatic.com/fp/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-p_e.jpg"];
    await f.db.update(homes).set({ source: "zillow", imageUrl: listing[0], listingPhotoUrls: listing }).where(eq(homes.id, f.homeId));
    const uploaded = await f.db.insert(photos).values([f.actors.buyer.userId, f.actors.partner.userId].map((uploadedByUserId, position) => ({
      homeId: f.homeId, uploadedByUserId, position, contentType: "image/webp", byteSize: 10, storageKey: `PRIVATE_BLOB_KEY_${position}`,
    }))).returning({ id: photos.id });
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      const { raw } = await read(f, role);
      expect(raw.data.gallery.slice(0, 2).map((photo: { url: string }) => photo.url)).toEqual(listing);
      expect(raw.data.gallery.slice(2).map((photo: { url: string }) => photo.url)).toEqual(uploaded.map(photo => `/api/photos/${photo.id}`));
      expect(raw.data.gallery.map((photo: { canDelete: boolean }) => photo.canDelete)).toEqual([false, false, role === "buyer", role === "buyer" || role === "partner"]);
      expect(JSON.stringify(raw)).not.toContain("PRIVATE_BLOB_KEY");
    }
  });

  it("shows only the current role-visible offer, never history or email-derived acknowledgment labels", async () => {
    const f = await apiFixture();
    await f.db.insert(offerIntents).values([
      { searchId: f.searchId, homeId: f.homeId, createdByUserId: f.actors.buyer.userId, status: "withdrawn", offerPriceCents: 1, note: "PRIVATE_OLD_OFFER" },
      { searchId: f.searchId, homeId: f.homeId, createdByUserId: f.actors.buyer.userId, status: "acknowledged", offerPriceCents: 42_000_000,
        note: "VISIBLE_CURRENT_OFFER", acknowledgedByUserId: f.actors.realtor.userId, acknowledgedAt: new Date(), ackNote: "VISIBLE_ACK" },
    ]);
    await f.db.update(user).set({ name: null, email: "PRIVATE_ACK_LOCAL@example.invalid" }).where(eq(user.id, f.actors.realtor.userId));
    for (const role of ["buyer", "partner", "realtor", "family"] as const) {
      const { raw } = await read(f, role);
      const wire = JSON.stringify(raw);
      expect(wire).not.toMatch(/PRIVATE_OLD_OFFER|PRIVATE_ACK_LOCAL|acknowledgedByUserId|offerHistory/);
      if (role === "family") expect(Object.hasOwn(raw.data, "offer")).toBe(false);
      else expect(raw.data.offer).toMatchObject({ priceCents: 42_000_000, note: "VISIBLE_CURRENT_OFFER", ackNote: "VISIBLE_ACK", ackBy: role === "realtor" ? "you" : "Member" });
      expect(raw.data.actions.map((action: { key: string }) => action.key)).not.toContain("remove");
    }
  });

  it("performs no writes, repairs, provider calls or synthetic checks on GET", async () => {
    const f = await apiFixture();
    const snapshot = async () => ({ home: await f.db.select().from(homes), facts: await f.db.select().from(propertyFactSources),
      jobs: (await f.db.execute(sql`select * from rule_jobs`)).rows });
    const before = await snapshot(), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("PROVIDER_MUST_NOT_RUN"));
    const facts = vi.spyOn(propertyRead, "readHomeFacts");
    const { raw } = await read(f);
    expect(raw.ok).toBe(true);
    expect(facts).toHaveBeenCalledWith(f.actors.buyer.userId, f.searchId, f.homeId, { scheduled: false });
    expect(fetch).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it("keeps ordinary supplementary failure a gap while preserving the readable home", async () => {
    const f = await apiFixture();
    vi.spyOn(propertyRead, "readHomeFacts").mockRejectedValue(new Error("PRIVATE_SUPPLEMENTARY_FAILURE"));
    const { response, raw } = await read(f);
    expect(response.status).toBe(200);
    expect(raw.data.propertyFacts).toBeNull();
    expect(JSON.stringify(raw)).not.toContain("PRIVATE_SUPPLEMENTARY_FAILURE");
  });

  it.each(["removed", "changed-role", "fenced", "deleted-home"] as const)("refuses the whole stale projection after %s during supplemental reads", async change => {
    const f = await apiFixture(); await privateContent(f);
    const original = propertyRead.readHomeFacts;
    vi.spyOn(propertyRead, "readHomeFacts").mockImplementation(async (...args) => {
      const result = await original(...args);
      if (change === "fenced") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
      else if (change === "deleted-home") await f.db.delete(homes).where(eq(homes.id, f.homeId));
      else await f.db.update(memberships).set(change === "removed" ? { removedAt: new Date() } : { role: "family" })
        .where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.buyer.userId)));
      return result;
    });
    const { response, raw } = await read(f);
    expect(response.status).toBe(404);
    expect(raw).toEqual({ ok: false, code: "not_found" });
  });

  it.each(["address", "Census"] as const)("retries once to bind header and context after a concurrent %s edit", async changed => {
    const f = await apiFixture(); await address(f, "1 Context Street", "Original county");
    const original = propertyRead.readHomeFacts;
    const facts = vi.spyOn(propertyRead, "readHomeFacts").mockImplementation(async (...args) => {
      const result = await original(...args);
      if (facts.mock.calls.length === 1) await address(f, changed === "address" ? "2 Context Street" : "1 Context Street", "New county");
      return result;
    });
    const { response, raw } = await read(f);
    expect(response.status).toBe(200); expect(facts).toHaveBeenCalledTimes(2);
    expect(raw.data.home.street).toBe(changed === "address" ? "2 Context Street" : "1 Context Street");
    expect(raw.data.jurisdictions.rows).toContainEqual({ label: "County", value: "New county" });
    expect(JSON.stringify(raw)).not.toContain("Original county");
  });

  it("bounds repeated context churn and masks context sections instead of mixing their address", async () => {
    const f = await apiFixture(); await address(f, "1 Context Street");
    const original = propertyRead.readHomeFacts;
    const facts = vi.spyOn(propertyRead, "readHomeFacts").mockImplementation(async (...args) => {
      const result = await original(...args);
      await address(f, `${facts.mock.calls.length + 1} Context Street`);
      return result;
    });
    const { response, raw } = await read(f);
    expect(response.status).toBe(200); expect(facts).toHaveBeenCalledTimes(2);
    expect(raw.data.propertyFacts).toBeNull(); expect(raw.data.jurisdictions.source).toBeNull();
    expect(raw.data.jurisdictions.rows.every((row: { value: string | null }) => row.value === null)).toBe(true);
  });
});
