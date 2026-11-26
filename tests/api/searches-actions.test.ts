import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveSearchResponseSchema, renameSearchResponseSchema } from "../../lib/api/v1/searches";
import { memberships, searches } from "../../lib/db/schema";
import { testRequestHeaders } from "../helpers/request-headers";
import { redirectPath } from "../helpers/redirect";
import { nextNodeRequest } from "../helpers/next-node-request";
import { apiFixture, apiRoles, type ApiRole, readServerResponse } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Context = { params: Promise<{ searchId: string }> };
type Handler = (request: Request, context: Context) => Promise<Response>;
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
async function endpoints() {
  const renamePath = "../../app/api/v1/searches/[searchId]/route";
  const leavePath = "../../app/api/v1/searches/[searchId]/leave/route";
  const rename = await import(renamePath).catch(() => ({}));
  const leave = await import(leavePath).catch(() => ({}));
  expect(rename.PATCH, "native search rename calls the existing buyer command").toBeTypeOf("function");
  expect(leave.POST, "native search leave calls the existing self-leave command").toBeTypeOf("function");
  return { rename: rename.PATCH as Handler, leave: leave.POST as Handler };
}
function request(f: Fixture, role: ApiRole, method: "PATCH" | "POST", body?: string) {
  return new Request(`http://localhost:3000/api/v1/searches/${f.searchId}${method === "POST" ? "/leave" : ""}`, {
    method, headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
    ...(body === undefined ? {} : { body }),
  });
}
const context = (searchId: string): Context => ({ params: Promise.resolve({ searchId }) });
function denied(role: ApiRole, action: "rename" | "leave") {
  if (role === "anonymous") return { status: 401, code: "unauthenticated" };
  if (role === "removed" || role === "nonmember") return { status: 404, code: "not_found" };
  if (action === "rename" ? role !== "buyer" : role === "buyer") return { status: 403, code: "forbidden" };
  return null;
}

describe("docs/specs/native-apps.md — search rename, leave and shared invalidation", () => {
  beforeEach(() => { vi.mocked(revalidatePath).mockClear(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("renames only for the buyer and returns the shared schema without extra command fields", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const role of apiRoles) {
      vi.mocked(revalidatePath).mockClear();
      const refusal = denied(role, "rename");
      const response = await routes.rename(request(f, role, "PATCH", JSON.stringify({ name: "  Renamed search  " })), context(f.searchId));
      expect(response.status, role).toBe(refusal?.status ?? 200);
      expect(await readServerResponse(response, renameSearchResponseSchema, [])).toEqual(refusal
        ? { ok: false, code: refusal.code } : { ok: true, data: {} });
      expect(vi.mocked(revalidatePath).mock.calls).toEqual(refusal ? [] : [[`/s/${f.searchId}`, "layout"]]);
    }
    expect((await f.db.select().from(searches).where(eq(searches.id, f.searchId)))[0].name).toBe("Renamed search");
  });

  it("checks every role before reading a malformed rename body", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const role of apiRoles) {
      const input = request(f, role, "PATCH", "{");
      const body = vi.spyOn(input, "body", "get");
      const refusal = denied(role, "rename");
      const response = await routes.rename(input, context(f.searchId));
      expect(response.status, role).toBe(refusal?.status ?? 400);
      expect(await readServerResponse(response, renameSearchResponseSchema, [])).toEqual(refusal
        ? { ok: false, code: refusal.code } : { ok: false, code: "validation", field: "name" });
      if (refusal) expect(body).not.toHaveBeenCalled();
      body.mockRestore();
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("uses strict shared rename input while retaining command trim and 80-character validation", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const invalid of [null, {}, { name: 1 }, { name: "" }, { name: "   " }, { name: "x".repeat(81) }, { name: "Valid", actorUserId: f.actors.buyer.userId }]) {
      const response = await routes.rename(request(f, "buyer", "PATCH", JSON.stringify(invalid)), context(f.searchId));
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, renameSearchResponseSchema, [])).toEqual({ ok: false, code: "validation", field: "name" });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    const padded = " ".repeat(200) + "x".repeat(80) + " ".repeat(200);
    const allowed = await routes.rename(request(f, "buyer", "PATCH", JSON.stringify({ name: padded })), context(f.searchId));
    expect(allowed.status).toBe(200);
    expect((await f.db.select().from(searches).where(eq(searches.id, f.searchId)))[0].name).toBe("x".repeat(80));
  });

  it("accepts exactly 64 KiB and refuses one extra streamed byte despite Content-Length", async () => {
    const routes = await endpoints(), f = await apiFixture();
    const json = JSON.stringify({ name: "Bounded rename" });
    const oversized = request(f, "buyer", "PATCH", json.padEnd(65_537, " "));
    oversized.headers.set("content-length", "1");
    const blocked = await routes.rename(oversized, context(f.searchId));
    expect(blocked.status).toBe(400);
    expect(await readServerResponse(blocked, renameSearchResponseSchema, [])).toEqual({ ok: false, code: "validation", field: "name" });
    expect(revalidatePath).not.toHaveBeenCalled();
    const allowed = await routes.rename(request(f, "buyer", "PATCH", json.padEnd(65_536, " ")), context(f.searchId));
    expect(allowed.status).toBe(200);
    expect(await readServerResponse(allowed, renameSearchResponseSchema, [])).toEqual({ ok: true, data: {} });
  });

  it("leaves only for current non-buyers, uses a local success href and returns not_found on retry", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const role of apiRoles) {
      vi.mocked(revalidatePath).mockClear();
      const refusal = denied(role, "leave");
      const response = await routes.leave(request(f, role, "POST"), context(f.searchId));
      expect(response.status, role).toBe(refusal?.status ?? 200);
      expect(await readServerResponse(response, leaveSearchResponseSchema, ["href"])).toEqual(refusal
        ? { ok: false, code: refusal.code } : { ok: true, data: { href: "/?left=1" } });
      expect(vi.mocked(revalidatePath).mock.calls).toEqual(refusal ? [] : [[`/s/${f.searchId}`, "layout"], ["/"]]);
      if (!refusal) {
        const [member] = await f.db.select().from(memberships).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors[role === "anonymous" ? "buyer" : role].userId)));
        expect(member.removedAt).not.toBeNull();
        vi.mocked(revalidatePath).mockClear();
        const retry = await routes.leave(request(f, role, "POST"), context(f.searchId));
        expect(retry.status).toBe(404);
        expect(await readServerResponse(retry, leaveSearchResponseSchema, ["href"])).toEqual({ ok: false, code: "not_found" });
        expect(revalidatePath).not.toHaveBeenCalled();
      }
    }
  });

  it("rejects every leave body after role admission without removing membership", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const role of apiRoles) {
      const response = await routes.leave(request(f, role, "POST", "{}"), context(f.searchId));
      const refusal = denied(role, "leave");
      expect(response.status, role).toBe(refusal?.status ?? 400);
      expect(await readServerResponse(response, leaveSearchResponseSchema, ["href"])).toEqual({ ok: false, code: refusal?.code ?? "validation" });
    }
    expect((await f.db.select().from(memberships).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.partner.userId))))[0].removedAt).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["Next Node adapter", "closed Web Stream"])("accepts a genuinely empty leave request from %s", async kind => {
    const routes = await endpoints(), f = await apiFixture();
    const base = request(f, "partner", "POST");
    const input = kind === "Next Node adapter" ? nextNodeRequest(base)
      : new Request(base, { body: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }), ...{ duplex: "half" } });
    expect(input.body).not.toBeNull();
    const response = await routes.leave(input, context(f.searchId));
    expect(response.status).toBe(200);
    expect(await readServerResponse(response, leaveSearchResponseSchema, ["href"]))
      .toEqual({ ok: true, data: { href: "/?left=1" } });
    expect((await f.db.select().from(memberships).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.partner.userId))))[0].removedAt).not.toBeNull();
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/s/${f.searchId}`, "layout"], ["/"]]);
  });

  it("checks rejected leave roles before accessing an empty stream", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const role of ["buyer", "nonmember", "removed", "anonymous"] as const) {
      const input = nextNodeRequest(request(f, role, "POST"));
      const body = vi.spyOn(input, "body", "get");
      const response = await routes.leave(input, context(f.searchId));
      expect(response.status).toBe(denied(role, "leave")!.status);
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects malformed IDs and fenced searches before parsing fields or changing membership", async () => {
    const routes = await endpoints(), f = await apiFixture();
    for (const searchId of ["not-a-uuid", crypto.randomUUID()]) {
      const input = request(f, "buyer", "PATCH", "{");
      const body = vi.spyOn(input, "body", "get");
      expect((await routes.rename(input, context(searchId))).status).toBe(404);
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
      expect((await routes.leave(request(f, "partner", "POST"), context(searchId))).status).toBe(404);
    }
    await f.db.execute(sql`update searches set deletion_request_id=${crypto.randomUUID()}::uuid where id=${f.searchId}`);
    expect((await routes.rename(request(f, "buyer", "PATCH", '{"name":"Cannot publish"}'), context(f.searchId))).status).toBe(404);
    expect((await routes.leave(request(f, "partner", "POST"), context(f.searchId))).status).toBe(404);
    expect((await f.db.select().from(searches).where(eq(searches.id, f.searchId)))[0].name).toBe("Fixture search");
    expect((await f.db.select().from(memberships).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.partner.userId))))[0].removedAt).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("keeps browser rename and leave results, redirects and invalidation identical to native commands", async () => {
    const routes = await endpoints(), f = await apiFixture();
    const web = await import("../../app/s/[searchId]/settings/actions");
    testRequestHeaders.current = new Headers({ cookie: f.actors.buyer.cookie });
    const form = new FormData(); form.set("searchId", f.searchId); form.set("name", "  Browser rename  ");
    expect(await web.renameSearchAction(null, form)).toEqual({ ok: true });
    const browserRename = [...vi.mocked(revalidatePath).mock.calls];
    vi.mocked(revalidatePath).mockClear();
    expect((await routes.rename(request(f, "buyer", "PATCH", '{"name":"Native rename"}'), context(f.searchId))).status).toBe(200);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual(browserRename);
    expect(browserRename).toEqual([[`/s/${f.searchId}`, "layout"]]);
    vi.mocked(revalidatePath).mockClear();
    form.set("name", " ");
    expect(await web.renameSearchAction(null, form)).toEqual({ ok: false, code: "validation", field: "name", name: " " });
    expect(revalidatePath).not.toHaveBeenCalled();
    testRequestHeaders.current = new Headers({ cookie: f.actors.partner.cookie });
    expect(await redirectPath(() => web.leaveSearchAction(f.searchId))).toBe("/?left=1");
    const browserLeave = [...vi.mocked(revalidatePath).mock.calls];
    vi.mocked(revalidatePath).mockClear();
    expect((await routes.leave(request(f, "family", "POST"), context(f.searchId))).status).toBe(200);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual(browserLeave);
    expect(browserLeave).toEqual([[`/s/${f.searchId}`, "layout"], ["/"]]);
  });

  it("preserves both existing browser schedule and undo invalidation calls through the shared helper", async () => {
    const f = await apiFixture();
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const web = await import("../../app/s/[searchId]/settings/actions");
    testRequestHeaders.current = new Headers({ cookie: f.actors.buyer.cookie });
    expect(await web.scheduleSearchDeletionAction(f.searchId, "Fixture search", crypto.randomUUID())).toMatchObject({ ok: true });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/s/${f.searchId}`, "layout"], ["/"]]);
    vi.mocked(revalidatePath).mockClear();
    expect(await web.undoSearchDeletionAction(f.searchId)).toEqual({ ok: true });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/s/${f.searchId}`, "layout"], ["/"]]);
  });
});
