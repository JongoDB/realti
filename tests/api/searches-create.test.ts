import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "../../lib/auth";
import { createSearchRequestSchema, createSearchResponseSchema } from "../../lib/api/v1/searches";
import { memberships, plans, searches } from "../../lib/db/schema";
import { scheduleSearchDeletion } from "../../lib/data-rights/deletion";
import { createSearch } from "../../lib/searches/create-search";
import { apiFixture, apiRoles, type ApiRole, readServerResponse } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
async function endpoint() {
  const path = "../../app/api/v1/searches/route";
  const route = await import(path).catch(() => ({}));
  expect(route.POST, "99b exposes createSearch through the native collection POST").toBeTypeOf("function");
  return route.POST as (request: Request) => Promise<Response>;
}
function request(f: Fixture, role: ApiRole, body: string) {
  return new Request("http://localhost:3000/api/v1/searches", { method: "POST", body,
    headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) } });
}

describe("docs/specs/native-apps.md — native create search", () => {
  beforeEach(() => { vi.mocked(revalidatePath).mockClear(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("lets every authenticated role create its own buyer membership using only the request cookie", async () => {
    const POST = await endpoint(), f = await apiFixture();
    for (const role of apiRoles) {
      const input = request(f, role, JSON.stringify(createSearchRequestSchema.parse({ name: `  ${role} search  ` })));
      // Additional identity headers cannot replace the authenticated cookie.
      input.headers.set("x-actor-user-id", f.actors.buyer.userId);
      const response = await POST(input);
      expect(response.status, role).toBe(role === "anonymous" ? 401 : 200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("location")).toBe(false);
      const parsed = await readServerResponse(response, createSearchResponseSchema, ["searchId", "href"]);
      if (role === "anonymous") { expect(parsed).toEqual({ ok: false, code: "unauthenticated" }); continue; }
      if (!parsed.ok) throw new Error(parsed.code);
      expect(parsed.data.href).toBe(`/s/${parsed.data.searchId}`);
      const [root] = await f.db.select().from(searches).where(eq(searches.id, parsed.data.searchId));
      expect(root).toMatchObject({ ownerUserId: f.actors[role].userId, name: `${role} search` });
      const [member] = await f.db.select().from(memberships).where(and(eq(memberships.searchId, root.id), eq(memberships.userId, f.actors[role].userId)));
      expect(member).toMatchObject({ role: "buyer", removedAt: null });
      expect(await f.db.select().from(plans).where(eq(plans.searchId, root.id))).toHaveLength(1);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects invalid names and forged fields without creating roots or invalidating caches", async () => {
    const POST = await endpoint(), f = await apiFixture();
    const before = await f.db.select().from(searches);
    for (const invalid of [null, {}, { name: 1 }, { name: "" }, { name: "   " }, { name: "x".repeat(81) },
      { name: "Forged", actorUserId: f.actors.buyer.userId }, { name: "Forged", ownerUserId: f.actors.buyer.userId },
      { name: "Forged", role: "buyer" }, { name: "Forged", href: "https://invalid.example/" }]) {
      const response = await POST(request(f, "partner", JSON.stringify(invalid)));
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, createSearchResponseSchema, ["searchId", "href"]))
        .toEqual({ ok: false, code: "validation", field: "name" });
    }
    const broken = await POST(request(f, "buyer", "{"));
    expect(broken.status).toBe(400);
    expect(await readServerResponse(broken, createSearchResponseSchema, ["searchId", "href"]))
      .toEqual({ ok: false, code: "validation", field: "name" });
    expect(await f.db.select().from(searches)).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("keeps command trimming for a heavily padded 80-character name and builds href from the created ID", async () => {
    const POST = await endpoint(), f = await apiFixture();
    const name = " ".repeat(200) + "x".repeat(80) + " ".repeat(200);
    const response = await POST(request(f, "buyer", JSON.stringify({ name })));
    expect(response.status).toBe(200);
    const parsed = await readServerResponse(response, createSearchResponseSchema, ["searchId", "href"]);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.href).toBe(`/s/${parsed.data.searchId}`);
    expect((await f.db.select().from(searches).where(eq(searches.id, parsed.data.searchId)))[0].name).toBe("x".repeat(80));
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns search_cap at five owned roots including a scheduled deletion", async () => {
    const POST = await endpoint(), f = await apiFixture();
    for (let index = 0; index < 4; index++) expect(await createSearch(f.actors.buyer.userId, `Owned ${index}`)).toMatchObject({ ok: true });
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const session = await getAuth().api.getSession({ headers: new Headers({ cookie: f.actors.buyer.cookie }) });
    if (!session) throw new Error("Missing buyer fixture session");
    expect(await scheduleSearchDeletion({ userId: session.user.id, sessionCreatedAt: session.session.createdAt }, f.searchId, "Fixture search", crypto.randomUUID())).toMatchObject({ ok: true });
    const response = await POST(request(f, "buyer", '{"name":"Sixth search"}'));
    expect(response.status).toBe(409);
    expect(await readServerResponse(response, createSearchResponseSchema, ["searchId", "href"]))
      .toEqual({ ok: false, code: "search_cap" });
    expect(await f.db.select().from(searches).where(eq(searches.ownerUserId, f.actors.buyer.userId))).toHaveLength(5);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("checks the authenticated session before reading any create fields", async () => {
    const POST = await endpoint(), f = await apiFixture();
    const input = request(f, "anonymous", "{");
    const body = vi.spyOn(input, "body", "get");
    const response = await POST(input);
    expect(response.status).toBe(401);
    expect(await readServerResponse(response, createSearchResponseSchema, ["searchId", "href"]))
      .toEqual({ ok: false, code: "unauthenticated" });
    expect(body).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("accepts exactly 64 KiB but rejects one extra byte with a forged Content-Length", async () => {
    const POST = await endpoint(), f = await apiFixture();
    const json = '{"name":"Bounded create"}';
    const oversized = request(f, "buyer", json.padEnd(65_537, " ")); oversized.headers.set("content-length", "1");
    const refused = await POST(oversized);
    expect(refused.status).toBe(400);
    expect(await readServerResponse(refused, createSearchResponseSchema, ["searchId", "href"]))
      .toEqual({ ok: false, code: "validation", field: "name" });
    const allowed = await POST(request(f, "buyer", json.padEnd(65_536, " ")));
    expect(allowed.status).toBe(200);
    expect(await readServerResponse(allowed, createSearchResponseSchema, ["searchId", "href"]))
      .toMatchObject({ ok: true, data: { href: expect.stringMatching(/^\/s\/[a-f0-9-]+$/) } });
    expect(await f.db.select().from(searches).where(eq(searches.ownerUserId, f.actors.buyer.userId))).toHaveLength(2);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("parses the public creation DTO while tolerating future response fields and codes", async () => {
    const POST = await endpoint(), f = await apiFixture();
    const response = await POST(request(f, "buyer", '{"name":"//untrusted.example/redirect"}'));
    expect(response.status).toBe(200);
    const raw = await response.json();
    expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
    expect(Object.keys(raw.data).sort()).toEqual(["href", "searchId"]);
    expect(raw.data.href).toBe(`/s/${raw.data.searchId}`);
    expect(createSearchResponseSchema.parse({ ...raw, futureEnvelope: true, data: { ...raw.data, futureField: "new" } })).toEqual(raw);
    expect(createSearchResponseSchema.parse({ ok: false, code: "future_create_refusal", futureField: "new" }))
      .toEqual({ ok: false, code: "future_create_refusal" });
  });
});
