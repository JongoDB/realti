import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { e2eListingFetch, e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { propertyFactsDeps } from "../../app/s/[searchId]/homes/property-facts-transport";
import { homes, memberships, propertyFactSources, requestLimitEvents, searches } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { reserveListingRead } from "../../lib/rate-limits";
import { nextNodeRequest } from "../helpers/next-node-request";
import { fixtureFetch } from "../jurisdictions/fixtures";
import { apiFixture, apiRoles, refusal, type ApiRole } from "./fixtures";

vi.mock("../../app/s/[searchId]/homes/census-transport", () => ({ censusFetch: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/property-facts-transport", () => ({ propertyFactsDeps: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
async function api() {
  const path = "../../app/api/v1/searches/[searchId]/homes/import/route";
  // A missing public endpoint is the initial RED, not an unresolved shared dependency.
  const route: Record<string, unknown> = existsSync(resolve("app/api/v1/searches/[searchId]/homes/import/route.ts"))
    ? await import(path) as Record<string, unknown> : {};
  expect(route.POST, "99e exposes the public import POST").toBeTypeOf("function");
  return { POST: route.POST as Handler, maxDuration: route.maxDuration };
}
const context = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId }) });
function request(f: Fixture, role: ApiRole, body: unknown, searchId = f.searchId) {
  return nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${searchId}/homes/import`, {
    method: "POST", headers: { "X-Realti-App": "0.2.0/1", "content-type": "application/json",
      ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
  }), [new TextEncoder().encode(JSON.stringify(body))]);
}
const portal = (n: number) => `https://www.zillow.com/homedetails/${n}-Main-St-Austin-TX-78701/${n}_zpid/`;
async function newRows(f: Fixture) {
  return (await f.db.select().from(homes).where(eq(homes.searchId, f.searchId))).filter(row => row.id !== f.homeId);
}
async function fill(f: Fixture, count: number) {
  await f.db.insert(homes).values(Array.from({ length: count }, (_, n) => ({
    searchId: f.searchId, source: "other" as const, sourceUrl: `https://example.com/cap/${n}`,
    canonicalUrl: `https://example.com/cap/${n}`, fieldProvenance: {}, savedByUserId: f.actors.buyer.userId,
  })));
}
async function exhaust(f: Fixture) {
  for (let n = 0; n < 30; n++) expect(await reserveListingRead(f.actors.buyer.userId)).toEqual({ ok: true });
}

describe("docs/specs/native-apps.md — 99e Add home import", () => {
  const listingIO = vi.fn<typeof fetch>();
  const censusIO = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.mocked(after).mockClear();
    vi.mocked(revalidatePath).mockClear();
    listingIO.mockReset().mockImplementation(e2eListingFetch);
    censusIO.mockReset().mockImplementation(fixtureFetch());
    vi.mocked(censusFetch).mockReset().mockResolvedValue(censusIO);
    vi.mocked(propertyFactsDeps).mockReset();
    vi.stubEnv("E2E", "1");
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  async function listingTransport() {
    const transports = await import("../../lib/api/v1/add-home-transports");
    vi.spyOn(transports, "listingFetch").mockResolvedValue(listingIO);
  }

  it("imports for exactly the page's four roles through real Next requests without echoing private input", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    expect(route.maxDuration).toBe(90);
    for (const role of apiRoles) {
      const response = await route.POST(request(f, role, { links: `https://example.com/private-${role}` }), context(f));
      const raw = await response.json();
      const denied = refusal(role);
      expect(response.status).toBe(denied?.status ?? 200);
      if (denied) expect(raw).toEqual({ ok: false, code: denied.code });
      else {
        const copy = "1 added. 0 already saved. 0 from the link. 0 skipped.";
        expect(raw).toEqual({ ok: true, data: { added: 1, already: 0, fromLink: 0, unread: false, skipped: 0,
          copy, href: `/s/${f.searchId}?list=${encodeURIComponent(copy)}` } });
        expect(JSON.stringify(raw)).not.toContain(`private-${role}`);
      }
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(await newRows(f)).toHaveLength(4);
    expect(after).toHaveBeenCalledTimes(4);
    expect(listingIO).not.toHaveBeenCalled();
    expect(censusIO).not.toHaveBeenCalled();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("admits current membership and fence before parsing any body or selecting a transport", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    const transport = await import("../../lib/api/v1/add-home-transports");
    const spy = vi.mocked(transport.listingFetch);
    for (const role of ["removed", "nonmember", "anonymous"] as const) {
      const req = request(f, role, { actor: "forged", links: "bad" });
      expect((await route.POST(req, context(f))).status).toBe(refusal(role)!.status);
      expect(req.bodyUsed).toBe(false);
    }
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    const req = request(f, "buyer", {});
    expect(await (await route.POST(req, context(f))).json()).toEqual({ ok: false, code: "not_found" });
    expect(req.bodyUsed).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(censusFetch).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("refuses forged fields, invalid types, zero accepted links and over forty unique links", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    for (const body of [{ links: "https://example.com/one", actor: f.actors.buyer.userId }, { links: [] }, {},
      { links: "   " }, { links: "not a link" },
      { links: Array.from({ length: 41 }, (_, n) => `https://example.com/${n}`).join("\n") }]) {
      const response = await route.POST(request(f, "buyer", body), context(f));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "validation" });
    }
    expect(await newRows(f)).toHaveLength(0);
    expect(listingIO).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("counts punctuation, canonical paste duplicates and invalid lines without rereading a saved home", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    await saveHome(f.actors.buyer.userId, f.searchId, { url: portal(1) });
    const response = await route.POST(request(f, "buyer", { links: `note\n${portal(1)}).\n${portal(1)}\nhttps://example.com/new;` }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 1, already: 1, fromLink: 0, skipped: 1, unread: false } });
    expect(listingIO).not.toHaveBeenCalled();
    expect(await f.db.select().from(requestLimitEvents).where(eq(requestLimitEvents.scope, "listing_read"))).toHaveLength(0);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("accepts forty ordinary links without a portal read", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    const response = await route.POST(request(f, "buyer", { links: Array.from({ length: 40 }, (_, n) => `https://example.com/forty/${n}`).join("\n") }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 40, already: 0, skipped: 0 } });
    expect(await newRows(f)).toHaveLength(40);
    expect(listingIO).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("uses three portal reads and stores the fourth home's address from its link", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    listingIO.mockImplementation(async () => new Response("refused", { status: 403 }));
    const response = await route.POST(request(f, "buyer", { links: [1, 2, 3, 4].map(portal).join("\n") }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 4, fromLink: 4, unread: true, skipped: 0 } });
    expect(listingIO).toHaveBeenCalledTimes(3);
    expect((await newRows(f)).map(row => row.addressLine).sort()).toEqual(["1 Main St", "2 Main St", "3 Main St", "4 Main St"]);
    expect(await f.db.select().from(requestLimitEvents).where(eq(requestLimitEvents.scope, "listing_read"))).toHaveLength(3);
  });

  it("reads a container once plus three same-site listings, not the container or a foreign site's home", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    listingIO.mockImplementation(async input => String(input).includes("favorites")
      ? new Response([1, 2, 3, 4].map(n => `<a href="${portal(n)}">home</a>`).join("") + `<a href="${e2eListings.second}">foreign</a>`)
      : new Response("refused", { status: 403 }));
    const response = await route.POST(request(f, "buyer", { links: "https://www.zillow.com/myzillow/favorites" }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 4, fromLink: 4, unread: true, skipped: 0 } });
    expect(listingIO).toHaveBeenCalledTimes(4);
    expect((await newRows(f)).every(row => !row.canonicalUrl.includes("favorites") && row.source === "zillow")).toBe(true);
  });

  it("returns an unread empty success without saving a refused container", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    listingIO.mockImplementation(async () => new Response("refused", { status: 403 }));
    const response = await route.POST(request(f, "buyer", { links: "https://www.zillow.com/myzillow/favorites" }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 0, already: 0, unread: true, skipped: 0 } });
    expect(await newRows(f)).toHaveLength(0);
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps normalized postal duplicates unchanged and counts them as already saved", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    const saved = await saveHome(f.actors.buyer.userId, f.searchId, { url: "https://example.com/postal", facts: { addressLine: "1 MAIN STREET", city: "Austin", zip: "78701", priceCents: 7 } });
    if (!saved.ok) throw new Error(saved.code);
    const before = await f.db.select().from(homes).where(eq(homes.id, saved.homeId));
    listingIO.mockImplementation(async () => new Response("refused", { status: 403 }));
    const response = await route.POST(request(f, "buyer", { links: portal(1) }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 0, already: 1, skipped: 0 } });
    expect(await f.db.select().from(homes).where(eq(homes.id, saved.homeId))).toEqual(before);
    expect(after).not.toHaveBeenCalled();
  });

  it("reports only completed counts when the cap is reached after one new save", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    await fill(f, 198);
    const response = await route.POST(request(f, "buyer", { links: "https://example.com/last-room\nhttps://example.com/over-cap\nhttps://example.com/unprocessed" }), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 1, already: 0, skipped: 0, unread: false } });
    expect(await f.db.select().from(homes).where(eq(homes.searchId, f.searchId))).toHaveLength(200);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("returns home_cap before any progress but retains a prior duplicate's successful summary", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    await fill(f, 199);
    const first = await route.POST(request(f, "buyer", { links: "https://example.com/over-cap" }), context(f));
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({ ok: false, code: "home_cap" });
    const second = await route.POST(request(f, "buyer", { links: "https://example.com/fixture\nhttps://example.com/over-cap" }), context(f));
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, data: { added: 0, already: 1, skipped: 0 } });
    expect(after).not.toHaveBeenCalled();
  });

  it.each([false, true])("keeps a real exhausted listing budget nested in HTTP 200 (container=%s), with header-only retry timing", async container => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    await exhaust(f);
    const response = await route.POST(request(f, "buyer", { links: container ? "https://www.zillow.com/myzillow/favorites" : `${portal(1)}\n${portal(2)}` }), context(f));
    expect(response.status).toBe(200);
    const raw = await response.json();
    expect(raw).toMatchObject({ ok: true, data: { added: container ? 0 : 2, unread: false, limit: { code: "listing_read_rate" } } });
    expect(raw.data.limit).toEqual({ code: "listing_read_rate" });
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(raw.data).not.toHaveProperty("retryAfter");
    expect(listingIO).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(container ? 0 : 1);
  });

  it("returns limit_unavailable as a partial success without fabricating a Retry-After hint", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    // Exercise the real limiter's storage-failure path in the isolated fixture DB.
    await f.db.execute(sql`create function pg_temp.deny_listing_reservation() returns trigger language plpgsql as $$ begin if NEW.scope='listing_read' then raise exception 'fixture unavailable'; end if; return NEW; end $$`);
    await f.db.execute(sql`create trigger deny_listing_reservation before insert on request_limit_events for each row execute function pg_temp.deny_listing_reservation()`);
    try {
      const response = await route.POST(request(f, "buyer", { links: portal(1) }), context(f));
      expect(response.status).toBe(200);
      const raw = await response.json();
      expect(raw).toMatchObject({ ok: true, data: { added: 1, fromLink: 1, unread: false } });
      expect(raw.data.limit).toEqual({ code: "limit_unavailable" });
      expect(raw.data).not.toHaveProperty("retryAfter");
      expect(response.headers.get("Retry-After")).toBeNull();
      expect(listingIO).not.toHaveBeenCalled();
    } finally {
      await f.db.execute(sql`drop trigger deny_listing_reservation on request_limit_events`);
      await f.db.execute(sql`drop function pg_temp.deny_listing_reservation()`);
    }
  });

  it("uses actual portal extraction and schedules only a deferred serial Census pass without facts or invalidation", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    const response = await route.POST(request(f, "buyer", { links: e2eListings.read }), context(f));
    expect(response.status).toBe(200);
    const [saved] = await newRows(f);
    expect(saved).toMatchObject({ addressLine: "2210 Brantley Rd", city: "China Grove", priceCents: 43990000 });
    expect(censusIO).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    const callback = vi.mocked(after).mock.calls[0][0];
    if (typeof callback !== "function") throw new Error("Expected deferred callback");
    await callback();
    expect(censusIO).toHaveBeenCalledOnce();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(await f.db.select().from(propertyFactSources)).toHaveLength(0);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("skips a home whose search is fenced during its listing read", async () => {
    const f = await apiFixture(), route = await api();
    await listingTransport();
    listingIO.mockImplementation(async () => {
      await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
      return new Response("refused", { status: 403 });
    });
    const response = await route.POST(request(f, "buyer", { links: portal(1) }), context(f));
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 0, skipped: 1 } });
    expect(await newRows(f)).toHaveLength(0);
    expect(after).not.toHaveBeenCalled();
    // The fence denies the save even though the underlying membership still exists.
    expect(await f.db.select().from(memberships).where(eq(memberships.userId, f.actors.buyer.userId))).toHaveLength(1);
  });
});
