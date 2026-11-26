import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { PUT, DELETE } from "../../app/api/v1/searches/[searchId]/homes/[homeId]/vote/route";
import { setVote } from "../../lib/homes/collaborate";
import { votes } from "../../lib/db/schema";
import { apiFixture, apiRoles, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
function request(f: Fixture, role: ApiRole, method: "PUT" | "DELETE", body?: unknown, raw?: string) {
  const input = new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes/${f.homeId}/vote`, {
    method, headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
  });
  const text = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  return nextNodeRequest(input, text === undefined ? [] : [new TextEncoder().encode(text)]);
}
const context = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
const voteOf = async (f: Fixture, userId: string) => (await f.db.select().from(votes).where(and(eq(votes.homeId, f.homeId), eq(votes.userId, userId))))[0];

describe("docs/specs/native-apps.md — 99c existing vote endpoint", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.mocked(revalidatePath).mockClear(); });

  it("sets a public vote note for every role, preserving omission and clearing only explicit null or blank", async () => {
    const f = await apiFixture();
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      for (const [body, expected] of [
        [{ vote: "yes", note: "  First note  " }, "First note"],
        [{ vote: "maybe" }, "First note"],
        [{ vote: "maybe", note: null }, null],
        [{ vote: "yes", note: " Again " }, "Again"],
        [{ vote: "yes", note: "   " }, null],
      ] as const) {
        const response = await PUT(request(f, role, "PUT", body), context(f));
        expect(response.status, role).toBe(200);
        expect(await response.json()).toEqual({ ok: true, data: {} });
        expect((await voteOf(f, f.actors[role].userId)).note).toBe(expected);
      }
    }
  });

  it("applies the 500-character note bound after trim and retains the previous note after refusal", async () => {
    const f = await apiFixture();
    const note = "x".repeat(500);
    const accepted = await PUT(request(f, "buyer", "PUT", { vote: "yes", note: `  ${note}  ` }), context(f));
    expect(accepted.status).toBe(200);
    expect((await voteOf(f, f.actors.buyer.userId)).note).toBe(note);
    const refused = await PUT(request(f, "buyer", "PUT", { vote: "yes", note: note + "x" }), context(f));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: "validation", field: "note" });
    expect((await voteOf(f, f.actors.buyer.userId)).note).toBe(note);
  });

  it("accepts a real Next zero-byte DELETE but refuses a supplied JSON body without clearing the vote", async () => {
    const f = await apiFixture();
    expect(await setVote(f.actors.buyer.userId, f.searchId, f.homeId, { vote: "yes", note: "Keep until clear" })).toEqual({ ok: true });
    const refused = await DELETE(request(f, "buyer", "DELETE", {}), context(f));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: "validation" });
    expect((await voteOf(f, f.actors.buyer.userId)).note).toBe("Keep until clear");
    for (let n = 0; n < 2; n++) {
      const input = request(f, "buyer", "DELETE");
      expect(input.body).not.toBeNull();
      const response = await DELETE(input, context(f));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, data: {} });
      expect(await voteOf(f, f.actors.buyer.userId)).toBeUndefined();
    }
  });

  it("admits current scope before consuming a malformed vote body", async () => {
    const f = await apiFixture();
    for (const role of apiRoles) {
      const input = request(f, role, "PUT", undefined, "{");
      const response = await PUT(input, context(f));
      const denied = role === "anonymous" ? "unauthenticated" : role === "removed" || role === "nonmember" ? "not_found" : null;
      expect(response.status, role).toBe(denied === "unauthenticated" ? 401 : denied ? 404 : 400);
      expect(await response.json()).toMatchObject({ ok: false, code: denied ?? "validation" });
      expect(input.bodyUsed, role).toBe(denied === null);
    }
  });

  it("invalidates the detail and list after each successful vote mutation and neither after refusal", async () => {
    const f = await apiFixture();
    expect((await PUT(request(f, "buyer", "PUT", { vote: "yes" }), context(f))).status).toBe(200);
    expect((await DELETE(request(f, "buyer", "DELETE"), context(f))).status).toBe(200);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      [`/s/${f.searchId}/homes/${f.homeId}`], [`/s/${f.searchId}`],
      [`/s/${f.searchId}/homes/${f.homeId}`], [`/s/${f.searchId}`],
    ]);
    vi.mocked(revalidatePath).mockClear();
    const refused = await PUT(request(f, "buyer", "PUT", { vote: "yes", actorUserId: f.actors.buyer.userId }), context(f));
    expect(refused.status).toBe(400);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
