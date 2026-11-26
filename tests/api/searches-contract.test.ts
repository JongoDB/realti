import { afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { memberships, searches } from "../../lib/db/schema";
import { apiFailureSchema } from "../../lib/api/v1/common";
import { apiFixture, type ApiRole } from "./fixtures";
import { minAppBuild, nativeApi } from "../../lib/version";
import {
  createSearchRequestSchema, createSearchResponseSchema, leaveSearchResponseSchema,
  renameSearchRequestSchema, renameSearchResponseSchema, scheduleSearchDeletionRequestSchema,
  scheduleSearchDeletionResponseSchema, searchDeletionStatusResponseSchema, searchesListResponseSchema,
  searchesParamsSchema, undoSearchDeletionResponseSchema,
} from "../../lib/api/v1/searches";

// Route handlers run outside Next's request store in this real-domain test.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const searchId = "12345678-1234-1234-1234-123456789012";
const requestedAt = "2026-11-26T13:00:00.000Z", purgeAfter = "2026-12-03T13:00:00.000Z";
function activeRow() {
  return { searchId, name: "Home", role: "buyer", owned: true, homeCount: 0, sharedBy: null,
    realtorName: "your agent", onDeal: false, home: null,
    actions: [{ key: "open", href: `/s/${searchId}` }, { key: "rename", href: `/s/${searchId}/settings` }] };
}
function list(rows: unknown[] = [activeRow()]) {
  return { ok: true, data: { rows, ownedCount: 1, ownedSearchCap: 5, deletionEnabled: false, redirectHref: null } };
}

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
type Endpoint = { name: string; method: string; path: string; handle: Handler };
async function endpoints(id: string): Promise<Endpoint[]> {
  const modules = [
    { path: "../../app/api/v1/searches/route", suffix: "", methods: ["GET", "POST"] },
    { path: "../../app/api/v1/searches/[searchId]/route", suffix: `/${id}`, methods: ["PATCH"] },
    { path: "../../app/api/v1/searches/[searchId]/leave/route", suffix: `/${id}/leave`, methods: ["POST"] },
    { path: "../../app/api/v1/searches/[searchId]/deletion/route", suffix: `/${id}/deletion`, methods: ["GET", "POST", "DELETE"] },
  ];
  const result: Endpoint[] = [];
  for (const entry of modules) {
    const routeExports: Record<string, Handler> = await import(entry.path);
    for (const method of entry.methods) {
      expect(routeExports[method], `${method} /api/v1/searches${entry.suffix}`).toBeTypeOf("function");
      result.push({ name: `${method} ${entry.suffix || "/"}`, method, path: `/api/v1/searches${entry.suffix}`, handle: routeExports[method] });
    }
  }
  return result;
}
function request(f: Fixture, endpoint: Endpoint, role: ApiRole, body?: BodyInit, extra?: Record<string, string>) {
  return new Request(`http://localhost:3000${endpoint.path}`, { method: endpoint.method,
    headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...extra },
    ...(body === undefined ? {} : { body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) }),
  });
}
const invoke = (f: Fixture, endpoint: Endpoint, value: Request) => endpoint.handle(value, { params: Promise.resolve({ searchId: f.searchId }) });
async function snapshot(f: Fixture) {
  return { searches: await f.db.select().from(searches).orderBy(searches.id), members: await f.db.select().from(memberships).orderBy(memberships.id),
    deletions: (await f.db.execute(sql`select * from data_deletion_requests order by id`)).rows };
}
function paddedJson(body: unknown, size: number) {
  const json = JSON.stringify(body);
  const text = json + " ".repeat(size - Buffer.byteLength(json));
  const bytes = new TextEncoder().encode(text);
  expect(bytes.byteLength).toBe(size);
  return new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(bytes.subarray(0, 31)); controller.enqueue(bytes.subarray(31, 65_530)); controller.enqueue(bytes.subarray(65_530)); controller.close();
  } });
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("docs/specs/native-apps.md · RLT-170 Switcher API contract", () => {
  it("reports nativeApi 4 after the additive 99c release without changing minAppBuild", () => {
    expect(nativeApi).toBe(4);
    expect(minAppBuild).toBe(0);
  });

  it("strips future list fields and drops only unknown actions while keeping future role and source values", () => {
    const row = activeRow();
    const raw = { ...list([{ ...row, role: "future-role", futureRow: true,
      home: { street: "Public street", source: "future-source", imageUrl: null, cover: null, futureHome: true },
      actions: [row.actions[0], { key: "future-action", href: 42 }, { ...row.actions[1], futureAction: true }],
    }]), futureEnvelope: true };
    const parsed = searchesListResponseSchema.parse(raw);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.rows[0]).toEqual({ ...row, role: "future-role",
      home: { street: "Public street", source: "future-source", imageUrl: null, cover: null } });
    expect(parsed).not.toHaveProperty("futureEnvelope");
  });

  it.each([{ actions: [{ key: "open", href: 42 }] }, { actions: [null] }, { actions: [{}] }, { homeCount: -1 }, { owned: "yes" }])("rejects a malformed known row instead of dropping it: %j", patch => {
    expect(searchesListResponseSchema.safeParse(list([{ ...activeRow(), ...patch }])).success).toBe(false);
  });

  it("keeps recovery separate from active cards and strips unrecognized recovery fields", () => {
    const common = { searchId, role: "family", owned: false, actions: [] };
    const parsed = searchesListResponseSchema.parse(list([{ ...common, name: "PRIVATE", homeCount: 99,
      deletion: { buyer: false, requestedAt, name: "PRIVATE", purgeAfter, requestId: "PRIVATE", canUndo: true, delayed: true } }]));
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.rows).toEqual([{ ...common, deletion: { buyer: false, requestedAt } }]);
    expect(searchesListResponseSchema.safeParse(list([{ ...common, deletion: { buyer: false, requestedAt: "not-a-date" } }])).success).toBe(false);
    expect(searchesListResponseSchema.safeParse(list([{ ...common, deletion: { buyer: true, requestedAt } }])).success).toBe(false);
  });

  it("allows root-erased buyer recovery without a name and future public request states", () => {
    const data = { buyer: true, requestedAt, purgeAfter, state: "future-state", canUndo: false, delayed: true };
    expect(searchDeletionStatusResponseSchema.parse({ ok: true, data: { ...data, progress: "PRIVATE", requestId: "PRIVATE" } }))
      .toEqual({ ok: true, data });
    expect(searchDeletionStatusResponseSchema.safeParse({ ok: true, data: { ...data, canUndo: "yes" } }).success).toBe(false);
    expect(searchDeletionStatusResponseSchema.safeParse({ ok: true, data: { ...data, purgeAfter: new Date(purgeAfter) } }).success).toBe(false);
  });

  it("accepts future error codes and strips extra command result fields", () => {
    for (const schema of [searchesListResponseSchema, createSearchResponseSchema, renameSearchResponseSchema, leaveSearchResponseSchema,
      scheduleSearchDeletionResponseSchema, undoSearchDeletionResponseSchema, searchDeletionStatusResponseSchema]) {
      expect(schema.parse({ ok: false, code: "future_refusal", field: "name", privateError: "PRIVATE" }))
        .toEqual({ ok: false, code: "future_refusal", field: "name" });
    }
    expect(createSearchResponseSchema.parse({ ok: true, data: { searchId, href: `/s/${searchId}`, privateResult: true } }))
      .toEqual({ ok: true, data: { searchId, href: `/s/${searchId}` } });
    expect(leaveSearchResponseSchema.parse({ ok: true, data: { href: "/?left=1", privateResult: true } }))
      .toEqual({ ok: true, data: { href: "/?left=1" } });
    for (const schema of [renameSearchResponseSchema, undoSearchDeletionResponseSchema]) expect(schema.parse({ ok: true, data: { privateResult: true } })).toEqual({ ok: true, data: {} });
    expect(scheduleSearchDeletionResponseSchema.parse({ ok: true, data: { requestedAt, purgeAfter, requestId: "PRIVATE" } }))
      .toEqual({ ok: true, data: { requestedAt, purgeAfter } });
  });

  it("keeps requests strict and leaves name trimming and UUID target admission to the commands", () => {
    for (const schema of [createSearchRequestSchema, renameSearchRequestSchema]) {
      expect(schema.parse({ name: "  Home  " })).toEqual({ name: "  Home  " });
      for (const extra of [{ actorUserId: "forged" }, { role: "buyer" }, { sessionCreatedAt: requestedAt }]) {
        expect(schema.safeParse({ name: "Home", ...extra }).success).toBe(false);
      }
      expect(schema.safeParse({ name: 1 }).success).toBe(false);
    }
    expect(searchesParamsSchema.parse({ searchId: "not-a-uuid" })).toEqual({ searchId: "not-a-uuid" });
    expect(searchesParamsSchema.safeParse({ searchId, role: "buyer" }).success).toBe(false);
  });

  it("requires the existing PostgreSQL UUID syntax and 1024-character confirmation bound", () => {
    const body = { confirmation: "Home", mutationId: searchId };
    expect(scheduleSearchDeletionRequestSchema.parse(body)).toEqual(body);
    expect(scheduleSearchDeletionRequestSchema.safeParse({ ...body, confirmation: "x".repeat(1024) }).success).toBe(true);
    expect(scheduleSearchDeletionRequestSchema.safeParse({ ...body, confirmation: "x".repeat(1025) }).success).toBe(false);
    for (const mutationId of ["", "bad", "12345678123412341234123456789012"]) expect(scheduleSearchDeletionRequestSchema.safeParse({ ...body, mutationId }).success).toBe(false);
    expect(scheduleSearchDeletionRequestSchema.safeParse({ ...body, actorUserId: "forged" }).success).toBe(false);
  });
});

describe("docs/specs/native-apps.md · every Switcher API handler admission and body contract", () => {
  it("guards all seven handlers before body reads and rejects absent cookies without CORS or writes", async () => {
    const f = await apiFixture(), handlers = await endpoints(f.searchId), before = await snapshot(f);
    expect(handlers).toHaveLength(7);
    const headers: Record<string, string>[] = [{}, { "X-Realti-App": "" }, { "X-Realti-App": "   " },
      ...["", "null", "http://localhost:3000", "https://other.example"].map(origin => ({ "X-Realti-App": "0.2.0/1", origin }))];
    for (const endpoint of handlers) {
      for (const values of headers) {
        const input = new Request(`http://localhost:3000${endpoint.path}`, { method: endpoint.method,
          headers: { cookie: f.actors.buyer.cookie, ...values },
          ...(["GET", "HEAD"].includes(endpoint.method) ? {} : { body: "PRIVATE_INVALID_BODY" }) });
        const body = vi.spyOn(input, "body", "get");
        const response = await invoke(f, endpoint, input);
        expect(response.status, endpoint.name).toBe(403);
        expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
        expect(body).not.toHaveBeenCalled();
      }
      const anonymous = request(f, endpoint, "anonymous", endpoint.method === "GET" ? undefined : "invalid");
      const body = vi.spyOn(anonymous, "body", "get");
      const response = await invoke(f, endpoint, anonymous);
      expect(response.status, endpoint.name).toBe(401);
      expect(apiFailureSchema.parse(await response.json())).toEqual({ ok: false, code: "unauthenticated" });
      expect(body).not.toHaveBeenCalled();
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["create", "rename", "schedule"] as const)("counts a streamed %s body in UTF-8 bytes at exactly 64 KiB regardless of Content-Length", async operation => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), handlers = await endpoints(f.searchId);
    const endpoint = handlers.find(row => operation === "create" ? row.name === "POST /" : operation === "rename" ? row.method === "PATCH" : row.name.endsWith("/deletion") && row.method === "POST")!;
    const body = operation === "schedule" ? { confirmation: "Fixture search", mutationId: crypto.randomUUID() } : { name: "é".repeat(40) };
    const before = await snapshot(f);
    const oversized = await invoke(f, endpoint, request(f, endpoint, "buyer", paddedJson(body, 65_537), { "Content-Length": "1" }));
    expect(oversized.status).toBe(400);
    expect(apiFailureSchema.parse(await oversized.json())).toMatchObject({ ok: false, code: "validation" });
    expect(await snapshot(f)).toEqual(before);
    const exact = await invoke(f, endpoint, request(f, endpoint, "buyer", paddedJson(body, 65_536), { "Content-Length": "999999" }));
    expect(exact.status).toBe(200);
    const schema = operation === "create" ? createSearchResponseSchema : operation === "rename" ? renameSearchResponseSchema : scheduleSearchDeletionResponseSchema;
    expect(schema.parse(await exact.json()).ok).toBe(true);
    expect(exact.headers.get("cache-control")).toBe("no-store");
  });

  it("checks rename and deletion membership and roles before touching malformed JSON", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), handlers = await endpoints(f.searchId), before = await snapshot(f);
    for (const endpoint of handlers.filter(row => row.method === "PATCH" || row.method === "POST" && row.name.endsWith("/deletion"))) {
      for (const role of ["partner", "family", "realtor", "removed", "nonmember"] as const) {
        const input = request(f, endpoint, role, "not-json"), body = vi.spyOn(input, "body", "get");
        const response = await invoke(f, endpoint, input);
        const member = ["partner", "family", "realtor"].includes(role);
        expect(response.status, `${endpoint.name} ${role}`).toBe(member ? 403 : 404);
        expect(await response.json()).toEqual({ ok: false, code: member ? "forbidden" : "not_found" });
        expect(body).not.toHaveBeenCalled();
      }
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it("rejects supplied leave and Undo bodies without executing either command", async () => {
    const f = await apiFixture(), handlers = await endpoints(f.searchId), before = await snapshot(f);
    for (const endpoint of handlers.filter(row => row.name.endsWith("/leave") || row.method === "DELETE")) {
      const response = await invoke(f, endpoint, request(f, endpoint, endpoint.method === "DELETE" ? "buyer" : "partner", "{}"));
      expect(response.status, endpoint.name).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation" });
    }
    expect(await snapshot(f)).toEqual(before);
  });

  it.each(["leave", "undo"] as const)("accepts a truthy zero-byte Next request stream for %s", async operation => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), handlers = await endpoints(f.searchId);
    if (operation === "undo") {
      const schedule = handlers.find(row => row.method === "POST" && row.name.endsWith("/deletion"))!;
      const scheduled = await invoke(f, schedule, request(f, schedule, "buyer", JSON.stringify({ confirmation: "Fixture search", mutationId: crypto.randomUUID() })));
      expect(scheduled.status).toBe(200);
      expect(scheduleSearchDeletionResponseSchema.parse(await scheduled.json()).ok).toBe(true);
    }
    const endpoint = handlers.find(row => operation === "leave" ? row.name.endsWith("/leave") : row.method === "DELETE")!;
    const empty = new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
    const input = request(f, endpoint, operation === "leave" ? "partner" : "buyer", empty);
    expect(input.body).not.toBeNull();
    const response = await invoke(f, endpoint, input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: operation === "leave" ? { href: "/?left=1" } : {} });
    const stored = await snapshot(f);
    if (operation === "leave") expect(stored.members.find(row => row.searchId === f.searchId && row.userId === f.actors.partner.userId)?.removedAt).toBeInstanceOf(Date);
    else {
      expect(stored.searches.find(row => row.id === f.searchId)?.deletionRequestId).toBeNull();
      expect(stored.deletions).toHaveLength(1);
      expect(stored.deletions[0]).toMatchObject({ state: "cancelled" });
    }
  });

  it("does not let a partner cookie or forged actor headers become the buyer", async () => {
    const f = await apiFixture(), handlers = await endpoints(f.searchId), before = await snapshot(f);
    const endpoint = handlers.find(row => row.method === "PATCH")!;
    const response = await invoke(f, endpoint, request(f, endpoint, "partner", JSON.stringify({ name: "FORGED" }), {
      "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer", "X-Realti-Session-Created-At": new Date().toISOString(),
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
    expect(await snapshot(f)).toEqual(before);
  });
});
