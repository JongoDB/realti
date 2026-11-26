import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { after } from "next/server";
import { homes } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { DELETE } from "../../app/api/v1/searches/[searchId]/homes/[homeId]/route";
import { removeHomeResponseSchema } from "../../lib/api/v1/homes";
import { DELETE as removeSelected } from "../../app/api/v1/searches/[searchId]/homes/route";
import { removeHomesResponseSchema } from "../../lib/api/v1/homes";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { captureLogStreams } from "../helpers/log-streams";
import { apiFixture, apiRoles, refusal } from "./fixtures";

describe("docs/specs/native-apps.md", () => {
  it("removing one home preserves the Server Action role matrix", async () => {
    const f = await apiFixture();
    for (const role of apiRoles) {
      const saved = await saveHome(f.actors.buyer.userId, f.searchId, { url: `https://example.com/${role}` });
      if (!saved.ok) throw new Error(saved.code);
      const response = await DELETE(f.request(role, `/${saved.homeId}`, "DELETE"), {
        params: Promise.resolve({ searchId: f.searchId, homeId: saved.homeId }),
      });
      const denied = refusal(role, true);
      expect(response.status).toBe(denied?.status ?? 200);
      expect(removeHomeResponseSchema.parse(await response.json())).toEqual(
        denied ? { ok: false, code: denied.code } : { ok: true, data: { homeId: saved.homeId } },
      );
      expect(await f.db.select().from(homes).where(eq(homes.id, saved.homeId))).toHaveLength(denied ? 1 : 0);
    }
  });

  it("removing selected homes preserves the household-only Server Action matrix", async () => {
    const f = await apiFixture();
    for (const role of apiRoles) {
      const saved = await saveHome(f.actors.buyer.userId, f.searchId, { url: `https://example.com/bulk-${role}` });
      if (!saved.ok) throw new Error(saved.code);
      const response = await removeSelected(f.request(role, "", "DELETE", { homeIds: [saved.homeId] }), {
        params: Promise.resolve({ searchId: f.searchId }),
      });
      const denied = refusal(role, true);
      expect(response.status).toBe(denied?.status ?? 200);
      expect(removeHomesResponseSchema.parse(await response.json())).toEqual(
        denied ? { ok: false, code: denied.code } : { ok: true, data: { removed: [saved.homeId], kept: [], missing: [] } },
      );
      expect(await f.db.select().from(homes).where(eq(homes.id, saved.homeId))).toHaveLength(denied ? 1 : 0);
    }
  });

  it("single removal refuses sent offer history while bulk removal returns kept and missing ids", async () => {
    const f = await apiFixture();
    expect((await applyOfferAction(f.actors.buyer.userId, f.searchId, f.homeId, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect((await applyOfferAction(f.actors.buyer.userId, f.searchId, f.homeId, "send")).ok).toBe(true);
    const context = { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) };
    const blocked = await DELETE(f.request("buyer", `/${f.homeId}`, "DELETE"), context);
    expect(blocked.status).toBe(409);
    expect(removeHomeResponseSchema.parse(await blocked.json())).toEqual({ ok: false, code: "offer_history_exists" });
    const saved = await saveHome(f.actors.buyer.userId, f.searchId, { url: "https://example.com/removable" });
    if (!saved.ok) throw new Error(saved.code);
    const missing = crypto.randomUUID();
    const removed = await removeSelected(f.request("partner", "", "DELETE", { homeIds: [saved.homeId, f.homeId, missing, saved.homeId] }), { params: Promise.resolve({ searchId: f.searchId }) });
    expect(removed.status).toBe(200);
    expect(removeHomesResponseSchema.parse(await removed.json())).toEqual({
      ok: true, data: { removed: [saved.homeId], kept: [f.homeId], missing: [missing] },
    });
    expect(await f.db.select().from(homes)).toHaveLength(1);
  });

  it("retains command validation, unique-id cap and search boundaries", async () => {
    const f = await apiFixture();
    const context = { params: Promise.resolve({ searchId: f.searchId }) };
    const before = await f.db.select().from(homes);
    for (const invalid of [null, {}, { homeIds: [] }, { homeIds: ["bad"] }, { homeIds: Array.from({ length: 201 }, () => crypto.randomUUID()) }]) {
      const response = await removeSelected(f.request("buyer", "", "DELETE", invalid), context);
      expect(response.status).toBe(400);
      expect(removeHomesResponseSchema.parse(await response.json())).toEqual({ ok: false, code: "validation" });
    }
    const malformed = await removeSelected(new Request(f.request("buyer", "", "DELETE", {}), { body: "{" }), context);
    expect(malformed.status).toBe(400);
    expect(removeHomesResponseSchema.parse(await malformed.json())).toEqual({ ok: false, code: "validation" });
    const other = await createSearch(f.actors.buyer.userId, "Other search");
    if (!other.ok) throw new Error(other.code);
    for (const params of [{ searchId: f.searchId, homeId: "bad" }, { searchId: "bad", homeId: f.homeId }, { searchId: other.searchId, homeId: f.homeId }]) {
      const response = await DELETE(f.request("buyer", `/${f.homeId}`, "DELETE"), { params: Promise.resolve(params) });
      expect(response.status).toBe(404);
      expect(removeHomeResponseSchema.parse(await response.json())).toEqual({ ok: false, code: "not_found" });
    }
    const cross = await removeSelected(f.request("buyer", "", "DELETE", { homeIds: [f.homeId] }), { params: Promise.resolve({ searchId: other.searchId }) });
    expect(removeHomesResponseSchema.parse(await cross.json())).toEqual({ ok: true, data: { removed: [], kept: [], missing: [f.homeId] } });
    expect(await f.db.select().from(homes)).toEqual(before);
    // The command limits unique IDs, rather than the transport limiting raw array length.
    const repeated = await removeSelected(f.request("buyer", "", "DELETE", { homeIds: Array(201).fill(f.homeId) }), context);
    expect(repeated.status).toBe(200);
    expect(removeHomesResponseSchema.parse(await repeated.json())).toEqual({ ok: true, data: { removed: [f.homeId], kept: [], missing: [] } });
  });

  it("fences both removal endpoints without deleting anything", async () => {
    const f = await apiFixture();
    const before = await f.db.select().from(homes);
    await f.db.execute(sql`update searches set deletion_request_id = ${crypto.randomUUID()}::uuid where id = ${f.searchId}`);
    const single = await DELETE(f.request("buyer", `/${f.homeId}`, "DELETE"), { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
    const bulk = await removeSelected(f.request("partner", "", "DELETE", { homeIds: [f.homeId] }), { params: Promise.resolve({ searchId: f.searchId }) });
    for (const response of [single, bulk]) {
      expect(response.status).toBe(404);
      expect(removeHomesResponseSchema.parse(await response.json())).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(homes)).toEqual(before);
  });

  it("returns the command's typed 500 on rollback, schedules no cleanup, and exposes no private error", async () => {
    const f = await apiFixture();
    vi.mocked(after).mockClear();
    const before = await f.db.select().from(homes);
    const logs = captureLogStreams();
    await f.db.execute(sql`create function api_refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'PRIVATE fixture address'; end $$`);
    await f.db.execute(sql`create trigger api_refuse_delete before delete on homes for each row execute function api_refuse_delete()`);
    try {
      const single = await DELETE(f.request("buyer", `/${f.homeId}`, "DELETE"), { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
      const bulk = await removeSelected(f.request("partner", "", "DELETE", { homeIds: [f.homeId] }), { params: Promise.resolve({ searchId: f.searchId }) });
      for (const response of [single, bulk]) {
        expect(response.status).toBe(500);
        expect(removeHomeResponseSchema.parse(await response.json())).toEqual({ ok: false, code: "remove_failed" });
      }
      expect(await f.db.select().from(homes)).toEqual(before);
      expect(after).not.toHaveBeenCalled();
      expect(JSON.stringify(logs.lines())).not.toContain("PRIVATE");
      expect(logs.stderr).toHaveBeenCalled();
    } finally {
      logs.restore();
      await f.db.execute(sql`drop trigger api_refuse_delete on homes`);
      await f.db.execute(sql`drop function api_refuse_delete()`);
    }
  });
});
