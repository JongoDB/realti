import { eq } from "drizzle-orm";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { propertyFactsDeps } from "../../app/s/[searchId]/homes/property-facts-transport";
import { addHomeSaveResponseSchema } from "../../lib/api/v1/add-home";
import { homes, memberships, propertyFactSources } from "../../lib/db/schema";
import { scheduleSearchDeletion } from "../../lib/data-rights/deletion";
import { issueListingReceipt } from "../../lib/homes/listing-receipt";
import { parseListingUrl } from "../../lib/listings/parse-url";
import { nationalSources } from "../../lib/property-facts/sources";
import type { PropertyFactSource } from "../../lib/property-facts/model";
import { captureLogStreams } from "../helpers/log-streams";
import { nextNodeRequest } from "../helpers/next-node-request";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import { apiFixture, apiRoles, refusal, type ApiRole } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/census-transport", () => ({ censusFetch: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/property-facts-transport", () => ({ propertyFactsDeps: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;

async function saveApi() {
  const route = await import("../../app/api/v1/searches/[searchId]/homes/route") as { POST?: Handler; maxDuration: number };
  expect(route.POST, "99e exposes the existing authoritative save through POST").toBeTypeOf("function");
  return { POST: route.POST!, maxDuration: route.maxDuration };
}

function request(f: Fixture, body: unknown, role: ApiRole = "buyer") {
  return nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes`, {
    method: "POST", headers: {
      "X-Realti-App": "test", "content-type": "application/json",
      ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }),
    },
  }), [new TextEncoder().encode(JSON.stringify(body))]);
}

async function submit(f: Fixture, body: unknown, role: ApiRole = "buyer") {
  const api = await saveApi();
  return api.POST(request(f, body, role), { params: Promise.resolve({ searchId: f.searchId }) });
}

async function savedHome(f: Fixture, response: Response) {
  expect(response.status).toBe(200);
  const raw = await response.json();
  addHomeSaveResponseSchema.parse(raw);
  expect(Object.keys(raw.data).sort()).toEqual(["homeId", "href"]);
  const [row] = await f.db.select().from(homes).where(eq(homes.id, raw.data.homeId));
  expect(row).toBeDefined();
  return row;
}

function proof(f: Fixture, url: string, facts: Parameters<typeof issueListingReceipt>[0]["facts"], overrides: Partial<Parameters<typeof issueListingReceipt>[0]> = {}, now = Date.now()) {
  const parsed = parseListingUrl(url);
  if (!parsed.ok) throw new Error("Invalid fixture URL");
  return issueListingReceipt({ actorId: f.actors.buyer.userId, searchId: f.searchId, canonicalUrl: parsed.canonicalUrl, facts, ...overrides }, process.env.AUTH_SECRET!, now);
}

describe("docs/specs/native-apps.md — 99e save", () => {
  const censusIO = vi.fn<typeof fetch>();
  const propertyIO = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.mocked(after).mockClear();
    vi.mocked(revalidatePath).mockClear();
    censusIO.mockReset().mockImplementation(fixtureFetch());
    propertyIO.mockReset().mockImplementation(async () => Response.json({ synthetic: true }));
    vi.mocked(censusFetch).mockReset().mockResolvedValue(censusIO);
    const nri = nationalSources.find(source => source.id === "fema.nri")!;
    const source: PropertyFactSource = { ...nri, load: async (_context, deps) => {
      const response = await deps.fetchImpl(nri.allowedUrls[0]);
      await response.text();
      return { status: "ready", facts: {} };
    } };
    vi.mocked(propertyFactsDeps).mockReset().mockResolvedValue({ sources: [source], fetchImpl: propertyIO });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("saves normalized facts for all four page roles and returns only the new home destination", async () => {
    const f = await apiFixture(), api = await saveApi();
    vi.mocked(after).mockClear();
    for (const role of apiRoles) {
      const response = await api.POST(request(f, {
        url: ` https://example.com/native-${role}?utm_source=private `,
        facts: { city: "  Hershey  ", state: "pa", priceCents: 43_990_000, beds: 3, baths: 2.5, garage: false, traits: { stories: 2 } },
      }, role), { params: Promise.resolve({ searchId: f.searchId }) });
      const raw = await response.json(), denied = refusal(role);
      expect(response.status, role).toBe(denied?.status ?? 200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      if (denied) expect(raw).toEqual({ ok: false, code: denied.code });
      else {
        if (role === "anonymous") throw new Error("Anonymous save unexpectedly admitted");
        expect(raw).toEqual({ ok: true, data: { homeId: expect.any(String), href: `/s/${f.searchId}/homes/${raw.data.homeId}` } });
        const [row] = await f.db.select().from(homes).where(eq(homes.id, raw.data.homeId));
        expect(row).toMatchObject({ savedByUserId: f.actors[role].userId, canonicalUrl: `https://example.com/native-${role}`, city: "Hershey", state: "PA", priceCents: 43_990_000, beds: 3, baths: 2.5, garage: false, traitFacts: { stories: 2 } });
      }
    }
    expect(after).toHaveBeenCalledTimes(4);
    expect(fetch).not.toHaveBeenCalled();
    expect(api.maxDuration).toBe(90);
  });

  it("returns scoped Open it on listing, canonical and postal duplicates without patching or scheduling", async () => {
    const f = await apiFixture();
    const first = await savedHome(f, await submit(f, {
      url: "https://www.zillow.com/homedetails/12-Test-St/777001_zpid/?utm_source=first",
      facts: { addressLine: "12 Test Street", city: "Fixture", state: "PA", zip: "19107", priceCents: 25_000_000 },
      imageUrl: "https://photos.zillowstatic.com/original.webp",
    }));
    vi.mocked(after).mockClear();
    for (const url of [
      "https://zillow.com/homedetails/other-slug/777001_zpid/",
      "https://redfin.com/PA/Fixture/12-Test-St/home/777002",
    ]) {
      const response = await submit(f, { url, facts: { addressLine: "12 Test St", city: "Fixture", zip: "19107", priceCents: 1 }, imageUrl: "https://photos.zillowstatic.com/overwrite.webp" });
      const raw = await response.json();
      expect(response.status).toBe(409);
      expect(raw).toEqual({ ok: false, code: "duplicate_home", homeId: first.id, href: `/s/${f.searchId}/homes/${first.id}` });
      addHomeSaveResponseSchema.parse(raw);
      expect((await f.db.select().from(homes).where(eq(homes.id, first.id)))[0]).toEqual(first);
    }
    const canonical = await submit(f, { url: "https://example.com/fixture?utm_source=new", facts: { city: "Overwrite" } });
    expect(await canonical.json()).toEqual({ ok: false, code: "duplicate_home", homeId: f.homeId, href: `/s/${f.searchId}/homes/${f.homeId}` });
    expect(after).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(censusIO).not.toHaveBeenCalled();
    expect(propertyIO).not.toHaveBeenCalled();
  });

  it("checks duplicates before the 200-home cap and refuses a new home without scheduling", async () => {
    const f = await apiFixture();
    await f.db.insert(homes).values(Array.from({ length: 199 }, (_, i) => ({
      searchId: f.searchId, savedByUserId: f.actors.buyer.userId, source: "other" as const,
      sourceUrl: `https://example.com/cap-${i}`, canonicalUrl: `https://example.com/cap-${i}`,
    })));
    expect(await (await submit(f, { url: "https://example.com/fixture" })).json()).toMatchObject({ ok: false, code: "duplicate_home", homeId: f.homeId });
    const response = await submit(f, { url: "https://example.com/over-cap", facts: { city: "Must not save" } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "home_cap" });
    expect(await f.db.select().from(homes)).toHaveLength(200);
    expect(after).not.toHaveBeenCalled();
  });

  it.each([
    ["", "invalid_url"], ["http://example.com/home", "https_required"],
    ["https://user:secret@example.com/home", "invalid_url"], ["https://127.0.0.1/home", "host_not_allowed"],
  ])("keeps command refusal %s on the URL field, including blank-link manual entry", async (url, code) => {
    const f = await apiFixture();
    const response = await submit(f, { url, facts: publicAddress });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, code, field: "url" });
    expect(await f.db.select().from(homes)).toHaveLength(1);
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps enum, range and half-step validation in the real command and refuses forged nested fields", async () => {
    const f = await apiFixture();
    for (const facts of [
      { priceCents: 0 }, { priceCents: 1.5 }, { beds: 1.5 }, { baths: 1.25 }, { parkingSpaces: 100 },
      { sqft: 0 }, { yearBuilt: 2101 }, { daysOnMarket: -1 }, { state: "XX" }, { zip: "abcde" },
      { propertyType: "invented" }, { status: "invented" }, { traits: { hvac: "invented" } },
      { source: "listing" }, { traits: { coordinates: [1, 2] } },
    ]) {
      const response = await submit(f, { url: "https://example.com/invalid-facts", facts });
      expect(response.status, JSON.stringify(facts)).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "validation" });
    }
    expect(await f.db.select().from(homes)).toHaveLength(1);
    expect(after).not.toHaveBeenCalled();
  });

  it("accepts command-normalized long padding and preserves null, false, zero and manual trait intent", async () => {
    const f = await apiFixture();
    const row = await savedHome(f, await submit(f, {
      url: "https://example.com/intent", facts: {
        city: `${" ".repeat(100)}Hershey${" ".repeat(100)}`, state: " pa ", zip: " 19107-1234 ",
        addressLine: null, summary: "", hoaMonthlyCents: 0, taxAnnualCents: 0, daysOnMarket: 0,
        garage: false, traits: { jurisdiction: "outside_city", garageStalls: 0, fenced: false },
      },
    }));
    expect(row).toMatchObject({ city: "Hershey", state: "PA", zip: "19107-1234", addressLine: null, summary: null, hoaMonthlyCents: 0, taxAnnualCents: 0, daysOnMarket: 0, garage: false, traitFacts: { jurisdiction: "outside_city", garageStalls: 0, fenced: false } });
  });

  it("preserves multiple actual receipts and revised or reverted fields without storing proof", async () => {
    const f = await apiFixture();
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true");
    const url = "https://zillow.com/homedetails/777003_zpid/";
    const first = proof(f, url, { beds: 3, garage: false, traits: { fenced: false } });
    const second = proof(f, url, { baths: 2.5, priceCents: 25_000_000 });
    const row = await savedHome(f, await submit(f, {
      url, facts: { beds: 3, garage: false, traits: { fenced: false }, baths: 2.5, priceCents: 25_000_000, summary: "Typed" },
      readReceipt: [first, second], revisedFields: ["priceCents", "traits.fenced"],
    }));
    expect(row.fieldProvenance).toEqual({ beds: "listing", garage: "listing", baths: "listing", price_cents: "user", summary: "user", "traits.fenced": "user" });
    expect(JSON.stringify(row)).not.toContain(first);
    expect(JSON.stringify(row)).not.toContain(second);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("saves facts as user when proof is expired, tampered, cross-scope or malformed; invalid siblings grant nothing", async () => {
    const f = await apiFixture();
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true");
    const facts = { beds: 3, garage: false };
    for (const [index, kind] of ["missing", "expired", "tampered", "actor", "search", "url", "object", "container", "revisions", "too-many", "valid-sibling"].entries()) {
      const url = `https://example.com/proof-${index}`;
      const valid = proof(f, url, facts);
      const token: unknown = kind === "missing" ? undefined : kind === "expired" ? proof(f, url, facts, {}, Date.now() - 86_400_001)
        : kind === "tampered" ? `${valid.slice(0, -5)}abcde` : kind === "actor" ? proof(f, url, facts, { actorId: f.actors.partner.userId })
        : kind === "search" ? proof(f, url, facts, { searchId: crypto.randomUUID() }) : kind === "url" ? proof(f, "https://example.com/other", facts)
        : kind === "object" ? { token: valid } : kind === "container" ? [valid, null] : kind === "too-many" ? Array(33).fill(valid)
        : kind === "valid-sibling" ? ["invalid", valid] : valid;
      const row = await savedHome(f, await submit(f, { url, facts, readReceipt: token, ...(kind === "revisions" ? { revisedFields: { beds: true } } : {}) }));
      expect(row).toMatchObject(facts);
      const origin = kind === "valid-sibling" ? "listing" : "user";
      expect(row.fieldProvenance, kind).toEqual({ beds: origin, garage: origin });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("retains provenance flag-off behavior despite valid proof", async () => {
    const f = await apiFixture();
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "false");
    const url = "https://example.com/flag-off", facts = { beds: 3, traits: { fenced: false } };
    const row = await savedHome(f, await submit(f, { url, facts, readReceipt: proof(f, url, facts) }));
    expect(row.fieldProvenance).toEqual({ beds: "user" });
  });

  it("drops unsafe gallery values, preserves accepted order and caps at 100 without fetching images", async () => {
    const f = await apiFixture();
    const photos = Array.from({ length: 101 }, (_, i) => `https://photos.zillowstatic.com/photo-${i}.webp`);
    const row = await savedHome(f, await submit(f, {
      url: "https://zillow.com/homedetails/777004_zpid/", imageUrl: "https://photos.zillowstatic.com/cover.webp",
      photoUrls: [photos[0], photos[0], "http://photos.zillowstatic.com/unsafe", "https://attacker.invalid/private", null, ...photos.slice(1)],
    }));
    expect(row.listingPhotoUrls).toEqual(photos.slice(0, 100));
    expect(row.imageUrl).toBe(photos[0]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("distinguishes an explicitly empty gallery from absent, malformed and all-refused galleries", async () => {
    const f = await apiFixture();
    for (const [i, photoUrls] of [undefined, [], {}, ["https://attacker.invalid/photo"]].entries()) {
      const row = await savedHome(f, await submit(f, { url: `https://zillow.com/homedetails/${777010 + i}_zpid/`, photoUrls, imageUrl: { unsafe: true } }));
      expect(row.listingPhotoUrls).toEqual(i === 1 ? [] : null);
      expect(row.imageUrl).toBeNull();
    }
  });

  it("rejects lost authority before reading the body and rechecks membership before publication", async () => {
    const f = await apiFixture(), api = await saveApi();
    for (const role of ["removed", "nonmember", "anonymous"] as const) {
      const input = request(f, { url: "https://example.com/denied" }, role);
      const body = vi.spyOn(input, "body", "get");
      const response = await api.POST(input, { params: Promise.resolve({ searchId: f.searchId }) });
      expect(response.status).toBe(role === "anonymous" ? 401 : 404);
      expect(body).not.toHaveBeenCalled();
      expect(input.bodyUsed).toBe(false);
    }
    vi.mocked(censusFetch).mockImplementationOnce(async () => {
      await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.actors.partner.userId));
      return censusIO;
    });
    const raced = await submit(f, { url: "https://example.com/revoked" }, "partner");
    expect(raced.status).toBe(404);
    expect(await raced.json()).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(homes)).toHaveLength(1);
    expect(after).not.toHaveBeenCalled();
  });

  it("rejects scheduled searches before body reads or dependency selection", async () => {
    const f = await apiFixture(), api = await saveApi();
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    expect(await scheduleSearchDeletion({ userId: f.actors.buyer.userId, sessionCreatedAt: new Date() }, f.searchId, "Fixture search", crypto.randomUUID())).toMatchObject({ ok: true });
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    vi.mocked(censusFetch).mockClear();
    vi.mocked(propertyFactsDeps).mockClear();
    const input = request(f, { url: "https://example.com/fenced" });
    const body = vi.spyOn(input, "body", "get");
    const response = await api.POST(input, { params: Promise.resolve({ searchId: f.searchId }) });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    expect(body).not.toHaveBeenCalled();
    expect(censusFetch).not.toHaveBeenCalled();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("defers real Census and property-facts writes until the captured callback and never invalidates cache", async () => {
    const f = await apiFixture();
    const row = await savedHome(f, await submit(f, { url: "https://example.com/deferred", facts: publicAddress }));
    expect(row.jurisdictionState).toBeNull();
    expect(await f.db.select().from(propertyFactSources)).toEqual([]);
    expect(censusIO).not.toHaveBeenCalled();
    expect(propertyIO).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    const [callback] = vi.mocked(after).mock.calls[0];
    if (typeof callback !== "function") throw new Error("Expected deferred callback");
    await callback();
    expect(censusIO).toHaveBeenCalledTimes(1);
    expect(propertyIO).toHaveBeenCalledTimes(1);
    const [resolved] = await f.db.select().from(homes).where(eq(homes.id, row.id));
    expect(resolved.jurisdictionState).toBe("PA");
    expect((await f.db.select().from(propertyFactSources))[0]).toMatchObject({ homeId: row.id, sourceId: "fema.nri", status: "ready", attemptId: null, leaseUntil: null });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["census", "facts"])("fails %s dependency configuration safely before committing a home", async factory => {
    const f = await apiFixture();
    const error = new Error("private-fetch-config-canary https://private.invalid/token", { cause: new Error("private-cause-canary") });
    if (factory === "census") vi.mocked(censusFetch).mockRejectedValueOnce(error);
    else vi.mocked(propertyFactsDeps).mockRejectedValueOnce(error);
    const logs = captureLogStreams();
    let raw: unknown;
    try {
      const response = await submit(f, { url: "https://example.com/config-failure", facts: { summary: "private-body-canary" } });
      expect(response.status).toBe(500);
      raw = await response.json();
    } finally { logs.restore(); }
    expect(raw).toEqual({ ok: false, code: "server_error" });
    expect(logs.lines().join("\n")).not.toMatch(/private-fetch-config-canary|private-cause-canary|private\.invalid|private-body-canary/);
    expect(await f.db.select().from(homes)).toHaveLength(1);
    expect(after).not.toHaveBeenCalled();
    expect(censusIO).not.toHaveBeenCalled();
    expect(propertyIO).not.toHaveBeenCalled();
  });
});
