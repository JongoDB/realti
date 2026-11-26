import { eq } from "drizzle-orm";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { propertyFactsDeps } from "../../app/s/[searchId]/homes/property-facts-transport";
import { homes, memberships, propertyFactSources } from "../../lib/db/schema";
import { scheduleSearchDeletion } from "../../lib/data-rights/deletion";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import * as census from "../../lib/jurisdictions/resolve-home";
import { nationalSources } from "../../lib/property-facts/sources";
import { homeFactsSkipStatuses } from "../../lib/property-facts/scheduling";
import type { PropertyFactSource } from "../../lib/property-facts/model";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { testRequestHeaders } from "../helpers/request-headers";
import { apiFixture, apiRoles, type ApiRole } from "./fixtures";

vi.mock("../../app/s/[searchId]/homes/census-transport", () => ({ censusFetch: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/property-facts-transport", () => ({ propertyFactsDeps: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Handler = (request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) => Promise<Response>;
async function factsApi() {
  const path = "../../app/api/v1/searches/[searchId]/homes/[homeId]/facts/check/route";
  const route = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(route.POST, "99c provides the explicit facts-check POST").toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/home-detail";
  const schemas = await import(schemaPath) as { factsCheckResponseSchema: z.ZodType };
  return { POST: route.POST as Handler, schema: schemas.factsCheckResponseSchema, maxDuration: route.maxDuration };
}
const context = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
function request(f: Fixture, role: ApiRole = "buyer", body?: string) {
  const input = new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes/${f.homeId}/facts/check`, {
    method: "POST", headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
  });
  return nextNodeRequest(input, body === undefined ? [] : [new TextEncoder().encode(body)]);
}
async function callbacks() {
  const pending = vi.mocked(after).mock.calls.map(([callback]) => callback);
  vi.mocked(after).mockClear();
  await Promise.all(pending.map(callback => {
    if (typeof callback !== "function") throw new Error("Expected a deferred facts callback");
    return callback();
  }));
}
async function addressed(f: Fixture) {
  await f.db.update(homes).set(publicAddress).where(eq(homes.id, f.homeId));
}

describe("docs/specs/native-apps.md — 99c explicit facts check", () => {
  const propertyIO = vi.fn<typeof fetch>();
  const censusIO = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.mocked(after).mockClear();
    propertyIO.mockReset().mockImplementation(async () => Response.json({ source: "synthetic public response" }));
    censusIO.mockReset().mockImplementation(fixtureFetch());
    vi.mocked(censusFetch).mockReset().mockResolvedValue(censusIO);
    const nri = nationalSources.find(source => source.id === "fema.nri")!;
    const source: PropertyFactSource = { ...nri, enabled: true, load: async (_context, deps) => {
      const response = await deps.fetchImpl(nri.allowedUrls[0]);
      await response.text();
      return { status: "ready", facts: {} };
    } };
    vi.mocked(propertyFactsDeps).mockReset().mockResolvedValue({ sources: [source], fetchImpl: propertyIO });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("gives the facts-check after host the same 90-second lifetime as the detail page", async () => {
    const api = await factsApi();
    const page = await import("../../app/s/[searchId]/homes/[homeId]/page");
    expect(page.maxDuration).toBe(90);
    expect(api.maxDuration).toBe(page.maxDuration);
  });

  it("reports whether the check was scheduled, exactly as the page decides", async () => {
    const f = await apiFixture(), api = await factsApi();
    const { default: Page } = await import("../../app/s/[searchId]/homes/[homeId]/page");
    testRequestHeaders.current = new Headers({ cookie: f.actors.buyer.cookie });
    for (const [status, scheduled] of [
      ["skipped", true], ...homeFactsSkipStatuses.map(status => [status, false] as const), ["resolved", true],
      ["partial", true], ["no_match", true], ["ambiguous", true],
      ["unavailable", true], ["insufficient_address", true],
    ] as const) {
      vi.mocked(after).mockClear();
      vi.mocked(propertyFactsDeps).mockClear();
      const resolve = vi.spyOn(census, "resolveHome").mockResolvedValue({ status });
      await Page({ params: context(f).params, searchParams: Promise.resolve({}) });
      const pageScheduled = vi.mocked(after).mock.calls.length === 1;
      expect(pageScheduled, status).toBe(scheduled);
      expect(resolve).toHaveBeenLastCalledWith(f.actors.buyer.userId, f.searchId, f.homeId, { fetchImpl: censusIO, mode: "render" });
      vi.mocked(after).mockClear();
      vi.mocked(propertyFactsDeps).mockClear();
      const response = await api.POST(request(f), context(f));
      expect(response.status, status).toBe(200);
      expect(await response.json(), status).toEqual({ ok: true, data: { scheduled: pageScheduled } });
      expect(resolve).toHaveBeenLastCalledWith(f.actors.buyer.userId, f.searchId, f.homeId, { fetchImpl: censusIO, mode: "render" });
      expect(after).toHaveBeenCalledTimes(scheduled ? 1 : 0);
      expect(propertyFactsDeps).toHaveBeenCalledTimes(scheduled ? 1 : 0);
      expect(propertyIO).not.toHaveBeenCalled();
    }
  });

  it("admits all four roles through the real Next adapter and returns no provider data", async () => {
    const f = await apiFixture(), api = await factsApi();
    for (const role of apiRoles) {
      const response = await api.POST(request(f, role), context(f));
      const raw = await response.json();
      api.schema.parse(raw);
      const denied = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : null;
      expect(response.status, role).toBe(denied === "unauthenticated" ? 401 : denied ? 404 : 200);
      expect(raw).toEqual(denied ? { ok: false, code: denied } : { ok: true, data: { scheduled: true } });
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(censusIO).not.toHaveBeenCalled(); // No usable address in this fixture.
    expect(vi.mocked(after).mock.calls).toHaveLength(4);
  });

  it("uses the actual Census and property-facts engines, keeps provider work deferred, and reuses completed results", async () => {
    const f = await apiFixture(), api = await factsApi();
    await addressed(f);
    const response = await api.POST(request(f), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { scheduled: true } });
    expect(censusIO).toHaveBeenCalledTimes(1);
    expect(propertyIO).not.toHaveBeenCalled();
    expect((await f.db.select().from(homes).where(eq(homes.id, f.homeId)))[0].jurisdictionState).toBe("PA");
    await callbacks();
    expect(propertyIO).toHaveBeenCalledTimes(1);
    expect((await f.db.select().from(propertyFactSources).where(eq(propertyFactSources.homeId, f.homeId)))[0]).toMatchObject({ sourceId: "fema.nri", status: "ready", attemptId: null, leaseUntil: null });
    expect((await api.POST(request(f), context(f))).status).toBe(200);
    await callbacks();
    expect(censusIO).toHaveBeenCalledTimes(1);
    expect(propertyIO).toHaveBeenCalledTimes(1);
  });

  it("keeps the scheduled handoff when the first passive read precedes the after claim", async () => {
    const f = await apiFixture(), api = await factsApi();
    await addressed(f);
    const response = await api.POST(request(f), context(f));
    expect(await response.json()).toEqual({ ok: true, data: { scheduled: true } });
    expect(after).toHaveBeenCalledTimes(1);
    expect(propertyIO).not.toHaveBeenCalled();
    expect(await f.db.select().from(propertyFactSources)).toEqual([]);

    const { GET } = await import("../../app/api/v1/searches/[searchId]/homes/[homeId]/route");
    const firstRead = await GET(nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes/${f.homeId}`, {
      headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors.buyer.cookie },
    })), context(f));
    expect(firstRead.status).toBe(200);
    expect((await firstRead.json()).data.propertyFacts.checking).toBe(false);
    expect(await f.db.select().from(propertyFactSources)).toEqual([]);
    expect(propertyIO).not.toHaveBeenCalled();

    await callbacks();
    expect(propertyIO).toHaveBeenCalledTimes(1);
    expect((await f.db.select().from(propertyFactSources))[0]).toMatchObject({ sourceId: "fema.nri", status: "ready" });
  });

  it.each(homeFactsSkipStatuses)("matches the page's skip rule for %s without constructing property dependencies", async status => {
    const f = await apiFixture(), api = await factsApi();
    vi.spyOn(census, "resolveHome").mockResolvedValueOnce({ status });
    const response = await api.POST(request(f), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { scheduled: false } });
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    expect(propertyIO).not.toHaveBeenCalled();
  });

  it.each(["skipped", "resolved", "partial", "no_match", "ambiguous", "unavailable", "insufficient_address"] as const)("matches the page's scheduling rule for %s with its existing factories", async status => {
    const f = await apiFixture(), api = await factsApi();
    const resolution = vi.spyOn(census, "resolveHome").mockResolvedValueOnce({ status });
    expect((await api.POST(request(f), context(f))).status).toBe(200);
    expect(resolution).toHaveBeenCalledWith(f.actors.buyer.userId, f.searchId, f.homeId, { fetchImpl: censusIO, mode: "render" });
    expect(propertyFactsDeps).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(propertyIO).not.toHaveBeenCalled();
  });

  it("does not start the second half when Census resolution throws, as on the page", async () => {
    const f = await apiFixture(), api = await factsApi();
    vi.spyOn(census, "resolveHome").mockRejectedValueOnce(new Error("PRIVATE_CENSUS_EXCEPTION"));
    const response = await api.POST(request(f), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { scheduled: false } });
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("rejects supplied bytes after role admission and refuses missing/removed scope before touching its body", async () => {
    const f = await apiFixture(), api = await factsApi();
    for (const role of apiRoles) {
      const input = request(f, role, "{}");
      const response = await api.POST(input, context(f));
      const denied = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : "validation";
      expect(response.status, role).toBe(denied === "unauthenticated" ? 401 : denied === "not_found" ? 404 : 400);
      expect(await response.json()).toEqual({ ok: false, code: denied });
      expect(input.bodyUsed, role).toBe(denied === "validation");
    }
    expect(censusFetch).not.toHaveBeenCalled();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("refuses a search fence even with deletion rollout off and rechecks authority inside the exported adapter", async () => {
    const f = await apiFixture(), api = await factsApi();
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    expect(await scheduleSearchDeletion({ userId: f.actors.buyer.userId, sessionCreatedAt: new Date() }, f.searchId, "Fixture search", crypto.randomUUID())).toMatchObject({ ok: true });
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    const response = await api.POST(request(f), context(f));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    const modulePath = "../../lib/api/v1/home-facts-check";
    const { checkHomeFacts } = await import(modulePath);
    expect(await checkHomeFacts(f.actors.buyer.userId, f.searchId, f.homeId, after)).toEqual({ ok: false, code: "not_found" });
    expect(censusFetch).not.toHaveBeenCalled();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
  });

  it("does not commit or schedule after a real Census response loses its current home authority", async () => {
    const f = await apiFixture(), api = await factsApi();
    await addressed(f);
    censusIO.mockImplementationOnce(async () => {
      await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.actors.buyer.userId));
      return fixtureFetch()("https://unused.test");
    });
    const response = await api.POST(request(f), context(f));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    expect((await f.db.select().from(homes).where(eq(homes.id, f.homeId)))[0].jurisdictionState).toBeNull();
    expect(propertyFactsDeps).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("respects a live Census lease and coalesces deferred property-fact claims without new provider paths", async () => {
    const f = await apiFixture(), api = await factsApi();
    await addressed(f);
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(publicAddress), jurisdictionLookup: {
      ...newLookup(Date.now()), attemptId: crypto.randomUUID(), leaseUntil: new Date(Date.now() + 30_000).toISOString(),
    } }).where(eq(homes.id, f.homeId));
    expect((await api.POST(request(f), context(f))).status).toBe(200);
    expect(censusIO).not.toHaveBeenCalled();
    await callbacks();
    expect(propertyIO).not.toHaveBeenCalled();
    await f.db.update(homes).set({ jurisdictionAddressKey: null, jurisdictionLookup: null }).where(eq(homes.id, f.homeId));
    expect((await api.POST(request(f), context(f))).status).toBe(200);
    expect((await api.POST(request(f), context(f))).status).toBe(200);
    await callbacks();
    expect(censusIO).toHaveBeenCalledTimes(1);
    expect(propertyIO).toHaveBeenCalledTimes(1);
  });
});
