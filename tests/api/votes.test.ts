import { describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { votes } from "../../lib/db/schema";
import { DELETE, PUT } from "../../app/api/v1/searches/[searchId]/homes/[homeId]/vote/route";
import { voteResponseSchema } from "../../lib/api/v1/homes";
import { setVote } from "../../lib/homes/collaborate";
import { createSearch } from "../../lib/searches/create-search";
import { apiFixture, apiRoles, refusal, readServerResponse } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

describe("docs/specs/native-apps.md", () => {
  it("PUT quick votes uses the Server Action role matrix and checks the shared response", async () => {
    const f = await apiFixture();
    for (const role of apiRoles) {
      const response = await PUT(f.request(role, `/${f.homeId}/vote`, "PUT", { vote: "yes" }), {
        params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }),
      });
      const body = await readServerResponse(response, voteResponseSchema, []);
      const denied = refusal(role);
      expect(response.status).toBe(denied?.status ?? 200);
      expect(body).toEqual(denied ? { ok: false, code: denied.code } : { ok: true, data: {} });
      if (!denied && role !== "anonymous") {
        expect((await f.db.select().from(votes).where(eq(votes.userId, f.actors[role].userId)))[0]?.vote).toBe("yes");
      }
    }
    expect(await f.db.select().from(votes)).toHaveLength(4);
  });

  it("DELETE quick votes preserves each role's refusal and clears only that viewer's vote", async () => {
    const f = await apiFixture();
    for (const actor of Object.values(f.actors)) await f.db.insert(votes).values({
      homeId: f.homeId, userId: actor.userId, vote: "maybe", voterRole: "family",
    });
    for (const role of apiRoles) {
      const response = await DELETE(f.request(role, `/${f.homeId}/vote`, "DELETE"), {
        params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }),
      });
      const denied = refusal(role);
      expect(response.status).toBe(denied?.status ?? 200);
      expect(await readServerResponse(response, voteResponseSchema, [])).toEqual(
        denied ? { ok: false, code: denied.code } : { ok: true, data: {} },
      );
      if (role !== "anonymous") expect(await f.db.select().from(votes).where(eq(votes.userId, f.actors[role].userId))).toHaveLength(denied ? 1 : 0);
    }
    expect(await f.db.select().from(votes)).toHaveLength(2);
  });

  it("quick-vote updates preserve notes and validation failures write nothing", async () => {
    const f = await apiFixture();
    await setVote(f.actors.buyer.userId, f.searchId, f.homeId, { vote: "yes", note: "Keep this note" });
    const context = { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) };
    const changed = await PUT(f.request("buyer", `/${f.homeId}/vote`, "PUT", { vote: "maybe" }), context);
    expect(await readServerResponse(changed, voteResponseSchema, [])).toEqual({ ok: true, data: {} });
    expect((await f.db.select().from(votes))[0]).toMatchObject({ vote: "maybe", note: "Keep this note" });
    const before = await f.db.select().from(votes);
    for (const invalid of [{ vote: "sure" }, {}, { vote: "no", actorUserId: f.actors.buyer.userId }, null, []]) {
      const response = await PUT(f.request("buyer", `/${f.homeId}/vote`, "PUT", invalid), context);
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, voteResponseSchema, [])).toEqual({ ok: false, code: "validation", field: "vote" });
    }
    const malformed = f.request("buyer", `/${f.homeId}/vote`, "PUT", {});
    const response = await PUT(new Request(malformed, { body: "{invalid" }), context);
    expect(response.status).toBe(400);
    expect(await readServerResponse(response, voteResponseSchema, [])).toEqual({ ok: false, code: "validation", field: "vote" });
    expect(await f.db.select().from(votes)).toEqual(before);
  });

  it("conceals missing and cross-search homes, and fences both vote methods without writes", async () => {
    const f = await apiFixture();
    const other = await createSearch(f.actors.buyer.userId, "Other search");
    if (!other.ok) throw new Error(other.code);
    for (const params of [
      { searchId: f.searchId, homeId: "bad" },
      { searchId: "bad", homeId: f.homeId },
      { searchId: f.searchId, homeId: crypto.randomUUID() },
      { searchId: other.searchId, homeId: f.homeId },
    ]) for (const method of [PUT, DELETE]) {
      const response = await method(f.request("buyer", `/${f.homeId}/vote`, method === PUT ? "PUT" : "DELETE", method === PUT ? { vote: "yes" } : undefined), { params: Promise.resolve(params) });
      expect(response.status).toBe(404);
      expect(await readServerResponse(response, voteResponseSchema, [])).toEqual({ ok: false, code: "not_found" });
    }
    await setVote(f.actors.buyer.userId, f.searchId, f.homeId, { vote: "yes" });
    const before = await f.db.select().from(votes);
    await f.db.execute(sql`update searches set deletion_request_id = ${crypto.randomUUID()}::uuid where id = ${f.searchId}`);
    for (const method of [PUT, DELETE]) {
      const response = await method(f.request("buyer", `/${f.homeId}/vote`, method === PUT ? "PUT" : "DELETE", method === PUT ? { vote: "no" } : undefined), { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
      expect(response.status).toBe(404);
      expect(await readServerResponse(response, voteResponseSchema, [])).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(votes)).toEqual(before);
  });
});
