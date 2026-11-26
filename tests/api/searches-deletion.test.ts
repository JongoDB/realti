import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { NodeNextRequest } from "next/dist/server/base-http/node";
import { NextRequestAdapter } from "next/dist/server/web/spec-extension/adapters/next-request";
import type { z } from "zod";
import { requireMember } from "../../lib/authz";
import { dataDeletionRequests, memberships, searches, session } from "../../lib/db/schema";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";
import { apiFixture, apiRoles, readServerResponse, type ApiRole } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
async function deletionApi() {
  const routePath = "../../app/api/v1/searches/[searchId]/deletion/route";
  const route = await import(routePath).catch(() => ({})) as Record<string, unknown>;
  for (const method of ["GET", "POST", "DELETE"]) expect(route[method], `99b provides deletion ${method}`).toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/searches";
  const schemas = await import(schemaPath) as Record<string, z.ZodType>;
  return { GET: route.GET as Handler, POST: route.POST as Handler, DELETE: route.DELETE as Handler, schemas };
}
function request(f: Fixture, role: ApiRole, method = "GET", body?: unknown, searchId = f.searchId) {
  return new Request(`http://localhost:3000/api/v1/searches/${searchId}/deletion`, {
    method, headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const context = (searchId: string) => ({ params: Promise.resolve({ searchId }) });
const confirmation = (mutationId = crypto.randomUUID()) => ({ confirmation: " Fixture search ", mutationId });
async function schedule(f: Fixture, POST: Handler, mutationId?: string) {
  const response = await POST(request(f, "buyer", "POST", confirmation(mutationId)), context(f.searchId));
  expect(response.status).toBe(200);
  return response.json() as Promise<{ ok: true; data: { requestedAt: string; purgeAfter: string } }>;
}

describe("docs/specs/native-apps.md — 99b deletion and recovery", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.mocked(revalidatePath).mockClear(); });

  it("schedules only for the buyer, trims confirmation server-side and exposes no request ID", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    for (const role of apiRoles.filter(role => role !== "buyer")) {
      const response = await api.POST(request(f, role, "POST", confirmation()), context(f.searchId));
      const code = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : "forbidden";
      expect(response.status, role).toBe(code === "unauthenticated" ? 401 : code === "not_found" ? 404 : 403);
      expect(await readServerResponse(response, api.schemas.scheduleSearchDeletionResponseSchema, [])).toEqual({ ok: false, code });
    }
    expect(await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId))).toEqual([]);
    const response = await api.POST(request(f, "buyer", "POST", confirmation()), context(f.searchId));
    expect(response.status).toBe(200);
    const result = await readServerResponse(response, api.schemas.scheduleSearchDeletionResponseSchema, ["requestedAt", "purgeAfter"]) as { data: { requestedAt: string; purgeAfter: string } };
    expect(Date.parse(result.data.purgeAfter) - Date.parse(result.data.requestedAt)).toBe(7 * 24 * 60 * 60 * 1000);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await requireMember(f.actors.buyer.userId, f.searchId)).toEqual({ ok: false, code: "not_found" });
    expect(revalidatePath).toHaveBeenCalledWith(`/s/${f.searchId}`, "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it("checks current roles before reading a malformed schedule body", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    for (const role of apiRoles) {
      const input = new Request(request(f, role, "POST"), { body: "{" });
      const response = await api.POST(input, context(f.searchId));
      const code = role === "buyer" ? "validation" : role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : "forbidden";
      expect(response.status, role).toBe(code === "validation" ? 400 : code === "unauthenticated" ? 401 : code === "not_found" ? 404 : 403);
      expect(await response.json()).toMatchObject({ ok: false, code });
      expect(input.bodyUsed, role).toBe(role === "buyer");
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns only notice time to other current members and buyer-only recovery fields", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi(), scheduled = await schedule(f, api.POST);
    vi.mocked(revalidatePath).mockClear();
    const before = await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId));
    for (const role of apiRoles) {
      const response = await api.GET(request(f, role), context(f.searchId));
      const denied = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : null;
      expect(response.status, role).toBe(denied === "unauthenticated" ? 401 : denied ? 404 : 200);
      const expectedKeys = role === "buyer" ? ["buyer", "requestedAt", "purgeAfter", "state", "canUndo", "delayed", "name"] : ["buyer", "requestedAt"];
      const result = await readServerResponse(response, api.schemas.searchDeletionStatusResponseSchema, expectedKeys);
      expect(result).toEqual(denied ? { ok: false, code: denied } : { ok: true, data: role === "buyer"
        ? { buyer: true, ...scheduled.data, state: "pending", canUndo: true, delayed: false, name: "Fixture search" }
        : { buyer: false, requestedAt: scheduled.data.requestedAt } });
    }
    expect(await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId))).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["old", "future"])("uses the request-cookie session, refusing a %s session without changing its fence", async age => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await f.db.update(session).set({ createdAt: new Date(Date.now() + (age === "old" ? -86_400_000 : 86_400_000)) }).where(eq(session.userId, f.actors.buyer.userId));
    const response = await api.POST(request(f, "buyer", "POST", confirmation()), context(f.searchId));
    expect(response.status).toBe(401);
    expect(await readServerResponse(response, api.schemas.scheduleSearchDeletionResponseSchema, [])).toEqual({ ok: false, code: "reauth_required" });
    expect((await f.db.select().from(searches).where(eq(searches.id, f.searchId)))[0].deletionRequestId).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("retains original deadlines across mutation and active-request retries; cancelled nonces cannot reschedule", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi(), mutation = crypto.randomUUID();
    const first = await schedule(f, api.POST, mutation);
    expect(await schedule(f, api.POST, mutation)).toEqual(first);
    expect(await schedule(f, api.POST)).toEqual(first);
    const undone = await api.DELETE(request(f, "buyer", "DELETE"), context(f.searchId));
    expect(undone.status).toBe(200);
    expect(await readServerResponse(undone, api.schemas.undoSearchDeletionResponseSchema, [])).toEqual({ ok: true, data: {} });
    const replay = await api.POST(request(f, "buyer", "POST", confirmation(mutation)), context(f.searchId));
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ ok: false, code: "undone" });
    expect((await f.db.select().from(searches).where(eq(searches.id, f.searchId)))[0].deletionRequestId).toBeNull();
    expect((await schedule(f, api.POST)).ok).toBe(true);
  });

  it("preserves status and owner-only Undo when new scheduling is disabled", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await schedule(f, api.POST);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    for (const role of apiRoles.filter(role => role !== "buyer")) {
      const response = await api.DELETE(request(f, role, "DELETE"), context(f.searchId));
      const code = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : "forbidden";
      expect(response.status, role).toBe(code === "unauthenticated" ? 401 : code === "not_found" ? 404 : 403);
      expect(await response.json()).toEqual({ ok: false, code });
    }
    expect((await api.GET(request(f, "buyer"), context(f.searchId))).status).toBe(200);
    const disabled = await api.POST(request(f, "buyer", "POST", confirmation()), context(f.searchId));
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toEqual({ ok: false, code: "deletion_disabled" });
    expect((await api.DELETE(request(f, "buyer", "DELETE"), context(f.searchId))).status).toBe(200);
    expect((await requireMember(f.actors.partner.userId, f.searchId)).ok).toBe(true);
    const retry = await api.DELETE(request(f, "buyer", "DELETE"), context(f.searchId));
    expect(retry.status).toBe(404);
    expect(await retry.json()).toEqual({ ok: false, code: "not_found" });
  });

  it.each(["next-adapter", "empty-web-stream"] as const)("accepts a zero-byte Undo body from %s", async representation => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await schedule(f, api.POST);
    const original = request(f, "buyer", "DELETE");
    const incoming = new IncomingMessage(new Socket());
    let input: Request;
    if (representation === "next-adapter") {
      incoming.url = original.url;
      incoming.method = "DELETE";
      incoming.headers = Object.fromEntries(original.headers);
      incoming.push(null);
      input = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming), new AbortController().signal);
    } else {
      input = new Request(original, { body: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }),
        ...{ duplex: "half" } });
    }
    try {
      expect(input.body).not.toBeNull();
      const response = await api.DELETE(input, context(f.searchId));
      expect(response.status).toBe(200);
      expect(await readServerResponse(response, api.schemas.undoSearchDeletionResponseSchema, [])).toEqual({ ok: true, data: {} });
      expect((await requireMember(f.actors.partner.userId, f.searchId)).ok).toBe(true);
      expect((await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId)))[0].state).toBe("cancelled");
    } finally { incoming.destroy(); }
  });

  it("refuses unauthorized Undo before consuming a supplied body", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await schedule(f, api.POST);
    for (const role of apiRoles.filter(role => role !== "buyer")) {
      const input = request(f, role, "DELETE", {});
      const response = await api.DELETE(input, context(f.searchId));
      const code = role === "anonymous" ? "unauthenticated" : ["removed", "nonmember"].includes(role) ? "not_found" : "forbidden";
      expect(response.status, role).toBe(code === "unauthenticated" ? 401 : code === "not_found" ? 404 : 403);
      expect(await response.json()).toEqual({ ok: false, code });
      expect(input.bodyUsed, role).toBe(false);
    }
    expect((await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId)))[0].state).toBe("pending");
  });

  it("requires fresh sign-in for Undo and refuses after the database deadline", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await schedule(f, api.POST);
    await f.db.update(session).set({ createdAt: new Date(Date.now() - 86_400_000) }).where(eq(session.userId, f.actors.buyer.userId));
    const stale = await api.DELETE(request(f, "buyer", "DELETE"), context(f.searchId));
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ ok: false, code: "reauth_required" });
    await f.db.update(session).set({ createdAt: new Date() }).where(eq(session.userId, f.actors.buyer.userId));
    await f.db.execute(sql`update data_deletion_requests set requested_at=now()-interval '8 days',purge_after=now()-interval '1 day' where search_id=${f.searchId}::uuid`);
    const late = await api.DELETE(request(f, "buyer", "DELETE"), context(f.searchId));
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ ok: false, code: "deletion_too_late" });
    expect((await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId)))[0].state).toBe("pending");
  });

  it("keeps wrong names, invalid nonces, extra identity fields and bodyful Undo from mutating", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    for (const [body, code, field] of [
      [{ ...confirmation(), confirmation: "fixture search" }, "confirmation_mismatch", "confirmation"],
      [{ ...confirmation(), mutationId: "bad" }, "validation", "mutationId"],
      [{ ...confirmation(), actorUserId: f.actors.buyer.userId }, "validation", undefined],
    ] as const) {
      const response = await api.POST(request(f, "buyer", "POST", body), context(f.searchId));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code, ...(field ? { field } : {}) });
    }
    await schedule(f, api.POST);
    vi.mocked(revalidatePath).mockClear();
    const bodyful = await api.DELETE(request(f, "buyer", "DELETE", {}), context(f.searchId));
    expect(bodyful.status).toBe(400);
    expect(await bodyful.json()).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId)))[0].state).toBe("pending");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves requester-only cleanup recovery after real worker root erasure", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture(), api = await deletionApi();
    await schedule(f, api.POST);
    const [row] = await f.db.select().from(dataDeletionRequests).where(eq(dataDeletionRequests.searchId, f.searchId));
    await f.db.execute(sql`update data_deletion_requests set requested_at=now()-interval '8 days',purge_after=now()-interval '1 day' where id=${row.id}::uuid`);
    const authority = { origin: "https://realti.example", projectId: "rlt170-local" };
    await f.db.execute(sql`insert into data_rights_runtime(id,worker_origin,project_id,generation) values(1,${authority.origin},${authority.projectId},1)
      on conflict(id) do update set worker_origin=excluded.worker_origin,project_id=excluded.project_id,generation=excluded.generation`);
    expect(await runSearchErasureWorker({ db: f.db, authority, requestId: row.id })).toMatchObject({ code: "ok", erased: 1 });
    expect(await f.db.select().from(searches).where(eq(searches.id, f.searchId))).toEqual([]);
    for (const role of ["buyer", "partner", "nonmember"] as const) {
      const response = await api.GET(request(f, role), context(f.searchId));
      expect(response.status).toBe(role === "buyer" ? 200 : 404);
      const raw = await response.json();
      api.schemas.searchDeletionStatusResponseSchema.parse(raw);
      if (role === "buyer") {
        expect(Object.keys(raw.data).sort()).toEqual(["buyer", "requestedAt", "purgeAfter", "state", "canUndo", "delayed"].sort());
        expect(raw.data).toMatchObject({ buyer: true, state: "cleanup_pending", canUndo: false });
      } else expect(raw).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(memberships).where(eq(memberships.searchId, f.searchId))).toEqual([]);
  });
});
