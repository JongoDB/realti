import { afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { apiFixture, apiRoles, refusal, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { e2eListingFetch, e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { listingReceiptFields } from "../../lib/homes/listing-receipt-core";
import { parseListingUrl } from "../../lib/listings/parse-url";
import { writeLedger } from "./plan-ledger";
import * as transports from "../../lib/api/v1/add-home-transports";
import * as members from "../../lib/members";
import { memberships, searches, user } from "../../lib/db/schema";
import { eq, and } from "drizzle-orm";
import { addHomeContextResponseSchema, addHomePreviewResponseSchema } from "../../lib/api/v1/add-home";
import * as logger from "../../lib/log";
import * as listingExtract from "../../lib/listings/extract";

type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
async function routes() {
  const previewPath = "../../app/api/v1/searches/[searchId]/homes/preview/route";
  const preview = await import(previewPath).catch(() => ({})) as { POST?: Handler };
  expect(preview.POST, "99e exposes authorized listing preview").toBeTypeOf("function");
  const contextPath = "../../app/api/v1/searches/[searchId]/homes/new/route";
  const context = await import(contextPath).catch(() => ({})) as { GET?: Handler };
  expect(context.GET, "99e exposes passive Add home context").toBeTypeOf("function");
  return { preview: preview.POST!, context: context.GET! };
}
function localListing() {
  vi.stubEnv("E2E", "1");
  vi.stubEnv("DATABASE_URL", "postgres://localhost:54359/realti_test");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3339");
  vi.stubEnv("VERCEL_ENV", undefined);
}
function request(f: Fixture, suffix: string, body?: unknown, role: ApiRole = "buyer") {
  return nextNodeRequest(new Request(`http://localhost:3339/api/v1/searches/${f.searchId}/homes${suffix}`, {
    method: body === undefined ? "GET" : "POST", headers: { "X-Realti-App": "test", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
  }), body === undefined ? [] : [new TextEncoder().encode(JSON.stringify(body))]);
}
const params = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId }) });
async function previewLedger(f: Fixture) {
  const tables = ["photos", "photo_uploads", "votes", "comments", "household_notes", "offer_intents", "offer_intent_events"];
  const entries = tables.flatMap(table => [sql`${table}::text`, sql`(select coalesce(jsonb_agg(to_jsonb(row) order by to_jsonb(row)::text),'[]'::jsonb) from ${sql.identifier(table)} row)`]);
  return { ...await writeLedger(f.db), ...(await f.db.execute<{ extra: Record<string, unknown[]> }>(sql`select jsonb_build_object(${sql.join(entries, sql`, `)}) as extra`)).rows[0].extra };
}
async function limiterRows(f: Fixture) {
  return { auth: (await f.db.execute(sql`select * from auth_rate_limits order by key_hash`)).rows,
    events: (await f.db.execute(sql`select * from request_limit_events order by id`)).rows };
}

describe("docs/specs/native-apps.md — Add home preview and context", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("returns only the accepted extraction and actor-bound receipt after one real listing reservation", async () => {
    const f = await apiFixture();
    localListing();
    const { preview } = await routes();
    const logs = vi.spyOn(logger, "logEvent");
    const response = await preview(request(f, "/preview", { url: e2eListings.read }), params(f));
    const raw = await response.json();
    expect(response.status).toBe(200);
    expect(raw).toMatchObject({ ok: true, data: { fetched: true, matched: true, facts: { addressLine: "2210 Brantley Rd", priceCents: 43_990_000 }, photoUrls: e2eListings.readPhotos, readReceipt: expect.any(String) } });
    expect(Object.keys(raw.data).sort()).toEqual(["facts", "fetched", "imageUrl", "matched", "missing", "photoUrls", "readReceipt", "traits", "uncertain"].sort());
    const parsed = parseListingUrl(e2eListings.read);
    if (!parsed.ok) throw new Error("Invalid fixture URL");
    expect(listingReceiptFields(raw.data.readReceipt, { actorId: f.actors.buyer.userId, searchId: f.searchId, canonicalUrl: parsed.canonicalUrl },
      { ...raw.data.facts, traits: raw.data.traits }, [], process.env.AUTH_SECRET!)).toContain("priceCents");
    expect((await f.db.execute(sql`select scope,subject_key from request_limit_events where scope='listing_read'`)).rows).toEqual([{ scope: "listing_read", subject_key: f.actors.buyer.userId }]);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(logs).not.toHaveBeenCalled();
  });

  it("projects exact nested facts and traits before client parsing even when extraction adds private fields", async () => {
    const f = await apiFixture();
    localListing();
    const extracted = {
      matched: true,
      facts: { addressLine: "2210 Brantley Rd", beds: 3, rawJsonLd: { privateCanary: "PRIVATE_FACT_EXTRACTION_CANARY" } },
      traits: { fenced: false, rawProviderMetadata: "PRIVATE_TRAIT_EXTRACTION_CANARY" },
      uncertain: [], missing: [], imageUrl: null, photoUrls: [],
    };
    vi.spyOn(listingExtract, "extractListing").mockReturnValueOnce(extracted);
    const { preview } = await routes();
    const response = await preview(request(f, "/preview", { url: e2eListings.read }), params(f));
    const raw = await response.json();
    expect(response.status).toBe(200);
    // These inspect the raw wire result, before a client schema can hide extras.
    expect(Object.keys(raw.data.facts).sort()).toEqual(["addressLine", "beds"]);
    expect(Object.keys(raw.data.traits).sort()).toEqual(["fenced"]);
    expect(raw.data.facts).toEqual({ addressLine: "2210 Brantley Rd", beds: 3 });
    expect(raw.data.traits).toEqual({ fenced: false });
    expect(JSON.stringify(raw)).not.toMatch(/rawJsonLd|rawProviderMetadata|privateCanary|PRIVATE_FACT_EXTRACTION_CANARY|PRIVATE_TRAIT_EXTRACTION_CANARY/);
    addHomePreviewResponseSchema.parse(raw);
  });

  it("returns all four roles' passive visibility names without user records, surnames or email fallbacks", async () => {
    const f = await apiFixture(), { context } = await routes();
    for (const [role, name, email] of [["buyer", "CaseyCanary PrivateBuyer", "CaseyCanary@example.invalid"], ["partner", "Pat PrivatePartner", "PRIVATE_PARTNER@example.invalid"],
      ["realtor", null, "PRIVATE_REALTOR@example.invalid"], ["family", "Faye PrivateFamily", "PRIVATE_FAMILY@example.invalid"]] as const) {
      await f.db.update(user).set({ name, email }).where(eq(user.id, f.actors[role].userId));
    }
    const expected = { buyer: ["Pat", "Member", "Faye"], partner: ["CaseyCanary", "Member", "Faye"], realtor: ["CaseyCanary", "Pat", "Faye"], family: ["CaseyCanary", "Pat", "Member"] };
    const before = await previewLedger(f), limits = await limiterRows(f);
    for (const role of apiRoles) {
      const response = await context(request(f, "/new?future=ignored", undefined, role), params(f)), raw = await response.json();
      const denied = refusal(role);
      expect(response.status).toBe(denied?.status ?? 200);
      if (denied) expect(raw).toEqual({ ok: false, code: denied.code });
      else expect(raw).toEqual({ ok: true, data: { searchId: f.searchId, names: expected[role as keyof typeof expected], closeHref: `/s/${f.searchId}` } });
      expect(JSON.stringify(raw)).not.toMatch(/PrivateBuyer|PrivatePartner|PrivateFamily|PRIVATE_|@|"userId"|"email"/);
      addHomeContextResponseSchema.parse(raw);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(await previewLedger(f)).toEqual(before);
    expect(await limiterRows(f)).toEqual(limits);
  });

  it("does not reserve reads for invalid, ordinary or unauthorized links", async () => {
    const f = await apiFixture();
    localListing();
    const { preview } = await routes(), before = await previewLedger(f), limits = await limiterRows(f);
    const cases = [["not a link", "invalid_url"], ["http://www.zillow.com/home", "https_required"], ["https://127.0.0.1/home", "host_not_allowed"]] as const;
    for (const [url, code] of cases) {
      const response = await preview(request(f, "/preview", { url }), params(f));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code, field: "url" });
    }
    const ordinary = await preview(request(f, "/preview", { url: "https://example.com/home" }), params(f));
    expect(await ordinary.json()).toEqual({ ok: true, data: { fetched: false, message: "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com." } });
    for (const role of ["removed", "nonmember", "anonymous"] as const) {
      const response = await preview(request(f, "/preview", { url: e2eListings.read }, role), params(f));
      expect(response.status).toBe(role === "anonymous" ? 401 : 404);
    }
    expect(await previewLedger(f)).toEqual(before);
    expect(await limiterRows(f)).toEqual(limits);
  });

  it("keeps blocked and mismatched portal pages as postal-only success without another home's facts or gallery", async () => {
    const f = await apiFixture();
    localListing();
    const { preview } = await routes(), before = await previewLedger(f);
    for (const [url, address] of [[e2eListings.blocked, "220 Ketner Farm Rd"], [e2eListings.different, "907 Old Mill Ct"]] as const) {
      const response = await preview(request(f, "/preview", { url }), params(f)), raw = await response.json();
      expect(response.status).toBe(200);
      expect(raw.data).toMatchObject({ readReceipt: expect.any(String) });
      if (raw.data.fetched) {
        expect(raw.data).toMatchObject({ facts: { addressLine: address }, imageUrl: null, photoUrls: [] });
        expect(raw.data.facts).not.toHaveProperty("priceCents");
      } else expect(Object.keys(raw.data).sort()).toEqual(["fetched", "message", "readReceipt"]);
      expect(JSON.stringify(raw)).not.toMatch(/15 Other St|250000|"html"|finalUrl/);
      addHomePreviewResponseSchema.parse(raw);
    }
    expect(await previewLedger(f)).toEqual(before);
    expect((await f.db.execute(sql`select count(*)::int as n from request_limit_events where scope='listing_read'`)).rows[0].n).toBe(2);
  });

  it("commits only the existing expired-row pruning and one admitted limiter event", async () => {
    const f = await apiFixture();
    localListing();
    const expired = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await f.db.execute(sql`insert into auth_rate_limits(key_hash,count,last_accepted_at,expires_at) values
      ('expired-preview-proof',1,now()-interval '2 days',now()-interval '1 second'),('live-preview-proof',1,now(),now()+interval '1 hour')`);
    for (const [id, scope, age] of [[expired[0], "magic_link_request", 2], [expired[1], "sign_in_code", 2], [expired[2], "listing_read", 25]] as const) {
      await f.db.execute(sql`insert into request_limit_events(id,scope,subject_key,created_at) values(${id}::uuid,${scope},'expired',now()-${age}*interval '1 hour')`);
    }
    const before = await previewLedger(f), limits = await limiterRows(f), { preview } = await routes();
    expect((await preview(request(f, "/preview", { url: e2eListings.read }), params(f))).status).toBe(200);
    const after = await limiterRows(f);
    expect(after.auth).toEqual(limits.auth.filter(row => row.key_hash !== "expired-preview-proof"));
    const surviving = limits.events.filter(row => !expired.includes(String(row.id)));
    expect(after.events.filter(row => surviving.some(old => old.id === row.id))).toEqual(surviving);
    const added = after.events.filter(row => !limits.events.some(old => old.id === row.id));
    expect(added).toEqual([expect.objectContaining({ scope: "listing_read", subject_key: f.actors.buyer.userId })]);
    expect(after.events).toHaveLength(surviving.length + 1);
    expect(await previewLedger(f)).toEqual(before);
  });

  it("prunes expired rows even on a refused reservation without fetching or adding a limiter event", async () => {
    const f = await apiFixture();
    localListing();
    await f.db.execute(sql`insert into request_limit_events(id,scope,subject_key,created_at)
      select gen_random_uuid(),'listing_read',${f.actors.buyer.userId},now()-interval '1 minute' from generate_series(1,30)`);
    const expired = crypto.randomUUID();
    await f.db.execute(sql`insert into request_limit_events(id,scope,subject_key,created_at) values(${expired}::uuid,'listing_read','expired',now()-interval '25 hours')`);
    const fetch = vi.fn(e2eListingFetch);
    vi.spyOn(transports, "listingFetch").mockResolvedValue(fetch);
    const limits = await limiterRows(f), before = await previewLedger(f), { preview } = await routes();
    const response = await preview(request(f, "/preview", { url: e2eListings.read }), params(f));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ ok: false, code: "listing_read_rate" });
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
    const after = await limiterRows(f);
    expect(after.events).toEqual(limits.events.filter(row => row.id !== expired));
    expect(after.auth).toEqual(limits.auth);
    expect(await previewLedger(f)).toEqual(before);
  });

  it.each((["read", "blocked", "different"] as const).flatMap(page =>
    (["role", "removed", "fence"] as const).map(change => ({ page, change })),
  ))("rejects a $change change after recorded $page listing I/O before returning facts or receipt", async ({ page, change }) => {
    const f = await apiFixture();
    localListing();
    const fetch = vi.fn<typeof globalThis.fetch>(async (...args) => {
      const response = await e2eListingFetch(...args);
      if (change === "fence") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
      else await f.db.update(memberships).set(change === "role" ? { role: "family" } : { removedAt: new Date() }).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.buyer.userId)));
      return response;
    });
    vi.spyOn(transports, "listingFetch").mockResolvedValue(fetch);
    const { preview } = await routes(), response = await preview(request(f, "/preview", { url: e2eListings[page] }), params(f));
    expect(response.status).toBe(404);
    const raw = await response.json();
    expect(raw).toEqual({ ok: false, code: "not_found" });
    expect(JSON.stringify(raw)).not.toMatch(/readReceipt|"facts"|"traits"|"data"/);
    expect(fetch).toHaveBeenCalledOnce();
    expect((await f.db.execute(sql`select count(*)::int as n from request_limit_events where scope='listing_read'`)).rows[0].n).toBe(1);
  });

  it("rechecks context authority after reading names without exposing the old roster", async () => {
    const f = await apiFixture();
    const actual = members.listMembers;
    vi.spyOn(members, "listMembers").mockImplementationOnce(async (...args) => {
      const result = await actual(...args);
      await f.db.update(memberships).set({ role: "family" }).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.buyer.userId)));
      return result;
    });
    const { context } = await routes(), response = await context(request(f, "/new"), params(f));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
  });
});
