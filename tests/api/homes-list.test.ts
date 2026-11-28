import { z } from "zod";
import { apiResponseSchema } from "../../lib/api/v1/common";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { GET } from "../../app/api/v1/searches/[searchId]/homes/route";
import { homeCardSchema, homesListDataSchema, homesListResponseSchema, type HomesListResponse } from "../../lib/api/v1/homes";
import { saveBrief } from "../../lib/brief/commands";
import { blankBrief } from "../../lib/brief/model";
import { getDb } from "../../lib/db/client";
import { homes, memberships, offerIntents, photos, searches, user, votes } from "../../lib/db/schema";
import { errorMessage, fallbackErrorMessage } from "../../lib/errors";
import { setVote } from "../../lib/homes/collaborate";
import { listHomes, saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { setTestRequestHeaders, testRequestHeaders } from "../helpers/request-headers";

async function fixture() {
  const { mailer } = await resetApp();
  const buyer = await signIn("api-buyer@example.com", mailer);
  const created = await createSearch(buyer.userId, "API homes");
  if (!created.ok) throw new Error(created.code);
  const searchId = created.searchId;
  async function add(slug: string, facts: Parameters<typeof saveHome>[2]["facts"] = {}) {
    const saved = await saveHome(buyer.userId, searchId, { url: `https://example.com/${slug}`, facts });
    if (!saved.ok) throw new Error(saved.code);
    return saved.homeId;
  }
  return { buyer, mailer, searchId, add };
}

function exactKeys(value: object, expected: readonly string[]) {
  expect(Object.keys(value).sort()).toEqual([...expected].sort());
}

// Check the wire object before the client schema strips unknown fields. Each
// nested projection has an explicit allowlist so accidental private fields fail.
function assertRawResponse(raw: HomesListResponse) {
  if (!raw.ok) {
    exactKeys(raw, ["ok", "code"]);
    return;
  }
  exactKeys(raw, ["ok", "data"]);
  const data = raw.data;
  exactKeys(data, ["searchId", "searchName", "nav", "allSearches", "viewer", "state", "homes", "groups", "savers", "counts", "briefActive", "briefSaved", "briefChips", "buyerName", "householdRail"]);
  for (const item of data.nav ?? []) exactKeys(item, item.badge === undefined ? ["key", "label", "href", "current"] : ["key", "label", "href", "current", "badge"]);
  exactKeys(data.viewer, ["userId", "name", "role"]);
  exactKeys(data.state, ["q", "view", "sort", "group", "filters"]);
  exactKeys(data.state.filters, ["myVote", "status", "propertyType", "site", "addedBy", "minBeds", "minBaths", "maxPrice", "addedFrom", "addedThrough"]);
  exactKeys(data.counts, ["all", "turn", "worth", "check", "ruled"]);
  exactKeys(data.householdRail, ["homeCount", "members"]);
  for (const member of data.householdRail.members) exactKeys(member, ["userId", "name", "role", "toVote"]);
  for (const group of data.groups) exactKeys(group, ["key", "title", "homeIds"]);
  for (const saver of data.savers) exactKeys(saver, ["userId", "name", "formerMember"]);
  for (const home of data.homes) {
    exactKeys(home, [
      "id", "city", "state", "addressLine", "zip", "formattedAddress", "priceCents", "beds", "baths", "sqft", "lotSqft",
      "status", "source", "canonicalUrl", "displayHost", "imageUrl", "listingPhotoUrls", "listingPhotoCount", "missingListingPhotos",
      "uploadedPhotos", "uploadedPhotoCount", "coverPhotoUrl", "matchOverall", "firstFailLabel", "pile", "fitLabel", "bonusLabel",
      "briefFailLabel", "briefFailLabels", "tally", "myVote", "voters", "fit", "missLabel", "commentCount", "waitingOnRealtor",
      "canRemove", "addedByUserId", "addedByName", "formerMember", "createdAt", "propertyType", "actions",
    ]);
    exactKeys(home.tally, ["yes", "maybe", "no", "unvoted"]);
    if (home.fit) exactKeys(home.fit, ["pass", "fail", "unknown", "total"]);
    for (const voter of home.voters) exactKeys(voter, ["userId", "name", "role", "vote"]);
    for (const photo of home.uploadedPhotos) exactKeys(photo, ["id", "url", "addedBy", "mine"]);
    for (const action of home.actions) {
      exactKeys(action, ["open", "open-new-tab", "plan", "listing", "edit"].includes(action.key) ? ["key", "href"] : ["key"]);
    }
  }
}

async function domainState() {
  const db = getDb();
  const [homeRows, searchRows, memberRows, voteRows, photoRows] = await Promise.all([
    db.select().from(homes).orderBy(homes.id),
    db.select().from(searches).orderBy(searches.id),
    db.select().from(memberships).orderBy(memberships.id),
    db.select().from(votes).orderBy(votes.homeId, votes.userId),
    db.select().from(photos).orderBy(photos.id),
  ]);
  return { homeRows, searchRows, memberRows, voteRows, photoRows };
}

async function read(searchId: string, query = "", headers?: HeadersInit) {
  const response = await GET(new Request(`http://localhost:3000/api/v1/searches/${searchId}/homes${query}`, {
    headers: headers ?? { "X-Realti-App": "0.2.0/1", cookie: testRequestHeaders.current.get("cookie") ?? "" },
  }), { params: Promise.resolve({ searchId }) });
  const raw = await response.json();
  assertRawResponse(raw);
  return { response, raw, body: homesListResponseSchema.parse(raw) };
}

describe("docs/specs/native-apps.md", () => {
  beforeEach(async () => { await resetApp(); });

  it("formats the postal address for copy-address without client-side formatting", async () => {
    const f = await fixture();
    await f.add("postal", { addressLine: "12 Fixture Street", city: "Boston", state: "MA", zip: "02108" });
    const { raw } = await read(f.searchId);
    expect(raw.data.homes[0].formattedAddress).toBe("12 Fixture Street, Boston, MA 02108");
  });

  it("returns the homes list and only the actions each role may take, with the server actions' refusals", async () => {
    const { mailer } = await resetApp();
    const buyer = await signIn("api-buyer@example.com", mailer);
    const created = await createSearch(buyer.userId, "API homes");
    if (!created.ok) throw new Error(created.code);
    const searchId = created.searchId;
    const saved = await saveHome(buyer.userId, searchId, {
      url: "https://example.com/home",
      facts: { addressLine: "12 Fixture Street", city: "Boston", state: "MA", zip: "02108" },
    });
    if (!saved.ok) throw new Error(saved.code);
    const buyerCookie = testRequestHeaders.current.get("cookie")!;
    for (const role of ["buyer", "partner", "realtor", "family", "removed", "nonmember"] as const) {
      const actor = role === "buyer" ? buyer : await signIn(`api-${role}@example.com`, mailer);
      if (role !== "buyer" && role !== "nonmember") {
        await getDb().insert(memberships).values({
          searchId, userId: actor.userId, role: role === "removed" ? "family" : role,
          removedAt: role === "removed" ? new Date() : null,
        });
      }
      const response = await GET(new Request(`http://localhost:3000/api/v1/searches/${searchId}/homes`, {
        headers: { "X-Realti-App": "0.2.0/1", cookie: role === "buyer" ? buyerCookie : testRequestHeaders.current.get("cookie")! },
      }), { params: Promise.resolve({ searchId }) });
      const raw = await response.json();
      assertRawResponse(raw);
      const body = homesListResponseSchema.parse(raw);
      const command = await listHomes(actor.userId, searchId);
      if (!command.ok) {
        expect(response.status).toBe(404);
        expect(body).toEqual(command);
        continue;
      }
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(body.ok).toBe(true);
      if (!body.ok) throw new Error(body.code);
      expect(body.data.viewer.role).toBe(role);
      expect(body.data.homes).toHaveLength(1);
      const home = body.data.homes[0];
      const { actions, formattedAddress, matchOverall, firstFailLabel, ...card } = home;
      expect(card).toEqual(command.homes[0]);
      // RLT-33 retired the legacy rules; the wire keeps an empty rule set's values (docs/specs/ci-hardening.md).
      expect([matchOverall, firstFailLabel]).toEqual(["unevaluated", null]);
      expect(formattedAddress).toBe("12 Fixture Street, Boston, MA 02108");
      expect(home.id).toBe(saved.homeId);
      expect(home.actions.find((action) => action.key === "plan")?.href).toBe(
        role === "family" ? undefined : `/s/${searchId}/plan?homeId=${saved.homeId}`,
      );
      expect(actions.map((action) => action.key)).toEqual(
        role === "buyer" || role === "partner"
          ? ["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select", "remove"]
          : role === "realtor"
            ? ["open", "open-new-tab", "plan", "listing", "copy-address"]
            : ["open", "open-new-tab", "listing", "copy-address"],
      );
      expect(home.actions.find((action) => action.key === "open")?.href).toBe(`/s/${searchId}/homes/${saved.homeId}`);
    }
  });

  it("lets a client with the pre-Plan action enum parse the response and drop plan", async () => {
    const f = await fixture();
    await f.add("old-client", { addressLine: "12 Fixture Street" });
    const { raw, body } = await read(f.searchId);
    if (!body.ok) throw new Error(body.code);
    expect(body.data.homes[0].actions.map(action => action.key)).toContain("plan");

    // Freeze the v1 client's original action enum and its tolerant preprocessing.
    const oldKey = z.enum(["open", "open-new-tab", "listing", "copy-address", "edit", "select", "remove"]);
    const oldActions = z.preprocess(value => Array.isArray(value)
      ? value.filter(action => typeof action !== "object" || action === null || !("key" in action)
        || typeof action.key !== "string" || oldKey.safeParse(action.key).success)
      : value, z.array(z.object({ key: oldKey, href: z.string().optional() })));
    const oldResponse = apiResponseSchema(homesListDataSchema.extend({
      homes: z.array(homeCardSchema.extend({ actions: oldActions })),
    })).parse(raw);
    if (!oldResponse.ok) throw new Error(oldResponse.code);
    expect(oldResponse.data.homes[0].actions).toEqual(body.data.homes[0].actions.filter(action => action.key !== "plan"));
  });

  it("projects filtered and sorted cards while rail counts use every home and pile counts precede the selected pile", async () => {
    const f = await fixture();
    await saveBrief(f.buyer.userId, f.searchId, { ...blankBrief, minBeds: 3 });
    const inexpensive = await f.add("cheap", { city: "Boston", beds: 4, priceCents: 20_000_000 });
    const expensive = await f.add("expensive", { city: "Boston", beds: 3, priceCents: 40_000_000 });
    await f.add("elsewhere", { city: "Concord", beds: 2, priceCents: 10_000_000 });
    await setVote(f.buyer.userId, f.searchId, inexpensive, { vote: "yes" });
    const { body } = await read(f.searchId, "?q=Boston&view=turn&sort=price-desc&group=city");
    expect(body.ok).toBe(true);
    if (!body.ok) throw new Error(body.code);
    expect(body.data.homes.map((home: { id: string }) => home.id)).toEqual([expensive]);
    expect(body.data.counts).toEqual({ all: 2, turn: 1, worth: 2, check: 0, ruled: 0 });
    expect(body.data.groups).toEqual([{ key: "boston", title: "Boston", homeIds: [expensive] }]);
    expect(body.data.householdRail).toEqual({ homeCount: 3, members: [{ userId: f.buyer.userId, name: "api-buyer", role: "buyer", toVote: 2 }] });
    expect(body.data.briefChips).toEqual(["3+ beds"]);
    expect(body.data).toMatchObject({ briefActive: true, briefSaved: true, buyerName: "api-buyer", searchName: "API homes" });
    const sorted = await read(f.searchId, "?q=Boston&sort=price-desc");
    expect(sorted.body.ok && sorted.body.data.homes.map((home: { id: string }) => home.id)).toEqual([expensive, inexpensive]);
  });

  it("preserves forgiving URL parsing, the first repeated query and legacy price units", async () => {
    const f = await fixture();
    const cheap = await f.add("cheap", { city: "Boston", priceCents: 20_000_000 });
    await f.add("expensive", { city: "Boston", priceCents: 40_000_000 });
    const { body } = await read(f.searchId, "?q=Boston&q=Concord&maxPriceCents=30000000&sort=bad&view=bad&group=pile&minBeds=no&addedFrom=2026-02-30");
    if (!body.ok) throw new Error(body.code);
    expect(body.data.homes.map((home: { id: string }) => home.id)).toEqual([cheap]);
    expect(body.data.state).toMatchObject({ q: "Boston", sort: "fit", view: "all", group: "", filters: { maxPrice: "300000", minBeds: "", addedFrom: "" } });
  });

  it("uses starter brief chips until saved and disables brief piles for an empty saved brief", async () => {
    const f = await fixture();
    const id = await f.add("home");
    const starter = await read(f.searchId);
    if (!starter.body.ok) throw new Error(starter.body.code);
    expect(starter.body.data.briefSaved).toBe(false);
    expect(starter.body.data.briefActive).toBe(true);
    expect(starter.body.data.briefChips.length).toBeGreaterThan(0);
    await saveBrief(f.buyer.userId, f.searchId, blankBrief);
    const { body } = await read(f.searchId, "?view=ruled");
    if (!body.ok) throw new Error(body.code);
    expect(body.data).toMatchObject({ briefSaved: true, briefActive: false, briefChips: [] });
    expect(body.data.homes.map((home: { id: string }) => home.id)).toEqual([id]);
    expect(body.data.homes[0].fit).toBeNull();
  });

  it("projects active members in role and first-name order, cookie photo paths and every navigation action", async () => {
    const f = await fixture();
    const id = await f.add("home", { city: "Boston" });
    for (const [name, role, removed] of [["Zoe Last", "realtor", false], ["Ada Last", "family", false], ["Pat Last", "partner", false], ["Ben Last", "family", false], ["Former Last", "family", true]] as const) {
      const person = await insertUser(`${name.split(" ")[0]}@example.com`);
      await getDb().update(user).set({ name }).where(eq(user.id, person.id));
      await getDb().insert(memberships).values({ searchId: f.searchId, userId: person.id, role, removedAt: removed ? new Date() : null });
    }
    const [photo] = await getDb().insert(photos).values({ homeId: id, storageKey: "fixture-only-photo-key", contentType: "image/webp", byteSize: 100, position: 0, uploadedByUserId: f.buyer.userId }).returning();
    const { body, raw } = await read(f.searchId);
    if (!body.ok) throw new Error(body.code);
    expect(body.data.householdRail.members.map((member: { name: string }) => member.name)).toEqual(["api-buyer", "Pat", "Ada", "Ben", "Zoe"]);
    const home = body.data.homes[0];
    expect(home.uploadedPhotos).toEqual([{ id: photo.id, url: `/api/photos/${photo.id}`, addedBy: "api-buyer", mine: true }]);
    expect(home.coverPhotoUrl).toBe(`/api/photos/${photo.id}`);
    expect(home.actions).toEqual([
      { key: "open", href: `/s/${f.searchId}/homes/${id}` },
      { key: "open-new-tab", href: `/s/${f.searchId}/homes/${id}` },
      { key: "plan", href: `/s/${f.searchId}/plan?homeId=${id}` },
      { key: "listing", href: "https://example.com/home" },
      { key: "copy-address" },
      { key: "edit", href: `/s/${f.searchId}/homes/${id}/edit` },
      { key: "select" }, { key: "remove" },
    ]);
    expect(JSON.stringify(raw)).not.toContain("fixture-only-photo-key");
    expect(JSON.stringify(raw)).not.toContain("storageKey");
  });

  it("omits copy without a postal address and removal with offer history, and keeps family offer state private", async () => {
    const f = await fixture();
    const id = await f.add("home");
    await getDb().insert(offerIntents).values({ searchId: f.searchId, homeId: id, createdByUserId: f.buyer.userId, offerPriceCents: 20_000_000, status: "sent" });
    const buyer = await read(f.searchId);
    if (!buyer.body.ok) throw new Error(buyer.body.code);
    expect(buyer.body.data.homes[0].actions.map((action: { key: string }) => action.key)).toEqual(["open", "open-new-tab", "plan", "listing", "edit", "select"]);
    expect(buyer.body.data.homes[0].waitingOnRealtor).toBe(true);
    const family = await signIn("family@example.com", f.mailer);
    await getDb().insert(memberships).values({ searchId: f.searchId, userId: family.userId, role: "family" });
    const result = await read(f.searchId);
    if (!result.body.ok) throw new Error(result.body.code);
    expect(result.body.data.homes[0]).toMatchObject({ waitingOnRealtor: false, canRemove: false });
    expect(result.body.data.homes[0].actions.map((action: { key: string }) => action.key)).toEqual(["open", "open-new-tab", "listing"]);
  });

  it("returns not_found for fenced and malformed searches without writing anything", async () => {
    const f = await fixture();
    const homeId = await f.add("home", { beds: 4 });
    await setVote(f.buyer.userId, f.searchId, homeId, { vote: "yes", note: "Retain the stored vote" });
    await getDb().insert(photos).values({ homeId, storageKey: "fenced-fixture-photo", contentType: "image/webp", byteSize: 100, position: 0, uploadedByUserId: f.buyer.userId });
    await getDb().execute(sql`update searches set deletion_request_id = ${crypto.randomUUID()} where id = ${f.searchId}`);
    const before = await domainState();
    for (const id of [f.searchId, "not-a-uuid", crypto.randomUUID()]) {
      const { response, body } = await read(id);
      expect(response.status).toBe(404);
      expect(body).toEqual({ ok: false, code: "not_found" });
      expect(await domainState()).toEqual(before);
    }
  });

  it("shows generic error copy for an unknown future response code", () => {
    const failure = homesListResponseSchema.parse({ ok: false, code: "future_refusal" });
    if (failure.ok) throw new Error("Expected a refusal");
    expect(errorMessage(failure.code)).toBe(fallbackErrorMessage);
  });

  it("requires a session and the native header, rejects every Origin and never enables CORS", async () => {
    const f = await fixture();
    const invalidHeaders: HeadersInit[] = [{}, { "X-Realti-App": " " }, { "X-Realti-App": "0.2.0/1", Origin: "" }, { "X-Realti-App": "0.2.0/1", Origin: "null" }, { "X-Realti-App": "0.2.0/1", Origin: "http://localhost:3000" }];
    for (const headers of invalidHeaders) {
      const { response, body } = await read(f.searchId, "", headers);
      expect(response.status).toBe(403);
      expect(body).toEqual({ ok: false, code: "forbidden" });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
    }
    setTestRequestHeaders(new Headers());
    const { response, body } = await read(f.searchId);
    expect(response.status).toBe(401);
    expect(body).toEqual({ ok: false, code: "unauthenticated" });
  });
});
