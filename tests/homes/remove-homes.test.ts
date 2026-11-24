import { captureLogStreams } from "../helpers/log-streams";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photoUploads, photos } from "../../lib/db/schema";
import { deleteHome, deleteHomes, saveHome } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  let buyerId: string;
  let searchId: string;
  beforeEach(async () => {
    await resetApp();
    buyerId = (await insertUser("buyer@example.com")).id;
    const created = await createSearch(buyerId, "Remove homes");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    const realtor = await insertUser("agent@example.com");
    await getDb().insert(memberships).values({ searchId, userId: realtor.id, role: "realtor" });
  });
  async function home(slug: string) {
    const saved = await saveHome(buyerId, searchId, { url: `https://example.com/${slug}` });
    if (!saved.ok) throw new Error(saved.code);
    return saved.homeId;
  }
  it("Removing three homes removes two, keeps the one with a sent request, and reports one already removed.", async () => {
    const first = await home("first");
    const second = await home("second");
    const kept = await home("kept");
    const missing = crypto.randomUUID();
    expect((await applyOfferAction(buyerId, searchId, kept, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect((await applyOfferAction(buyerId, searchId, kept, "send")).ok).toBe(true);
    const result = await deleteHomes(buyerId, searchId, [first, second, kept, missing]);
    expect(result).toEqual({ ok: true, removed: [first, second].sort(), kept: [kept], missing: [missing] });
    expect(await getDb().select({ id: homes.id }).from(homes).where(eq(homes.searchId, searchId))).toEqual([{ id: kept }]);
  });
  it("refuses family and realtor, conceals strangers, and authenticates first", async () => {
    const id = await home("auth");
    expect(await deleteHomes(null, searchId, [id])).toEqual({ ok: false, code: "unauthenticated" });
    expect(await deleteHome(null, searchId, "bad")).toEqual({ ok: false, code: "unauthenticated" });
    const stranger = await insertUser("stranger@example.com");
    expect(await deleteHomes(stranger.id, searchId, [id])).toEqual({ ok: false, code: "not_found" });
    for (const role of ["family", "realtor"]) {
      const person = await insertUser(`${role}@example.com`);
      await getDb().insert(memberships).values({ searchId, userId: person.id, role });
      expect(await deleteHomes(person.id, searchId, [id])).toEqual({ ok: false, code: "forbidden" });
      expect(await deleteHome(person.id, searchId, "bad")).toEqual({ ok: false, code: "forbidden" });
    }
    const partner = await insertUser("partner@example.com");
    await getDb().insert(memberships).values({ searchId, userId: partner.id, role: "partner" });
    expect(await deleteHomes(partner.id, searchId, [id])).toEqual({ ok: true, removed: [id], kept: [], missing: [] });
  });
  it("validates ids and the unique cap, collapses duplicates, and conceals another search's home", async () => {
    const id = await home("limits");
    for (const ids of [[], ["bad"], [id, "bad"], Array.from({ length: 201 }, () => crypto.randomUUID()), null]) {
      expect(await deleteHomes(buyerId, searchId, ids as string[])).toEqual({ ok: false, code: "validation" });
    }
    const other = await insertUser("other@example.com");
    const created = await createSearch(other.id, "Other");
    if (!created.ok) throw new Error(created.code);
    const saved = await saveHome(other.id, created.searchId, { url: "https://example.com/other" });
    if (!saved.ok) throw new Error(saved.code);
    expect(await deleteHomes(buyerId, searchId, [saved.homeId])).toEqual({ ok: true, removed: [], kept: [], missing: [saved.homeId] });
    expect(await deleteHomes(buyerId, searchId, Array(201).fill(id))).toEqual({ ok: true, removed: [id], kept: [], missing: [] });
    expect(await deleteHomes(buyerId, searchId, Array.from({ length: 200 }, () => crypto.randomUUID()))).toMatchObject({ ok: true });
  });
  it("docs/specs/ci-hardening.md · RLT-153: rollback schedules no cleanup or success log on either stream", async () => {
    const first = await home("rollback-1");
    const second = await home("rollback-2");
    const schedule = vi.fn();
    const logs = captureLogStreams();
    await getDb().execute(sql`create function refuse_home_delete() returns trigger language plpgsql as $$ begin raise exception 'fixture'; end $$`);
    await getDb().execute(sql`create trigger refuse_home_delete before delete on homes for each row execute function refuse_home_delete()`);
    try {
      expect(await deleteHomes(buyerId, searchId, [first, second], schedule)).toEqual({ ok: false, code: "remove_failed" });
      expect(await getDb().select().from(homes)).toHaveLength(2);
      expect(schedule).not.toHaveBeenCalled();
      expect(logs.lines().map(line => JSON.parse(line)).filter((entry) => entry.event === "home.deleted")).toEqual([]);
      expect(logs.stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ level: "error", msg: "home removal failed", event: "home.remove_failed", code: "P0001" }) + "\n");
    } finally {
      await getDb().execute(sql`drop trigger refuse_home_delete on homes`);
      await getDb().execute(sql`drop function refuse_home_delete()`);
      logs.restore();
    }
  });
  it("logs only unknown for a non-Postgres transaction error", async () => {
    const id = await home("unknown-error");
    const transaction = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(Object.assign(new Error(`private home ${id} https://example.com/private`), { code: "private-code" }));
    const logs = captureLogStreams();
    try {
      expect(await deleteHomes(buyerId, searchId, [id])).toEqual({ ok: false, code: "remove_failed" });
      expect(logs.lines()).toHaveLength(1);
      expect(logs.stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ level: "error", msg: "home removal failed", event: "home.remove_failed", code: "unknown" }) + "\n");
    } finally { transaction.mockRestore(); logs.restore(); }
  });
  it("wraps a single removal without changing its result, keeps all offer history, and removes drafts", async () => {
    const draft = await home("draft");
    expect((await applyOfferAction(buyerId, searchId, draft, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect(await deleteHome(buyerId, searchId, draft)).toEqual({ ok: true, homeId: draft });
    expect(await deleteHome(buyerId, searchId, draft)).toEqual({ ok: false, code: "not_found" });
    expect(await deleteHome(buyerId, searchId, "bad")).toEqual({ ok: false, code: "not_found" });
    const kept = await home("withdrawn");
    await applyOfferAction(buyerId, searchId, kept, "create", { offerPriceCents: 100 });
    await applyOfferAction(buyerId, searchId, kept, "send");
    await applyOfferAction(buyerId, searchId, kept, "withdraw");
    expect(await deleteHome(buyerId, searchId, kept)).toEqual({ ok: false, code: "offer_history_exists" });
  });

  it("returns after commit, defers unique photo and incomplete-upload cleanup, and ignores completed originals", async () => {
    const id = await home("photos");
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    const photoKey = `homes/${id}/ready`;
    const pendingKey = `homes/${id}/pending`;
    const originalKey = `homes/${id}/already-deleted-original`;
    await getDb().insert(photos).values({ homeId: id, storageKey: photoKey, contentType: "image/webp", byteSize: 5, position: 0, uploadedByUserId: buyerId });
    await getDb().insert(photoUploads).values([
      { homeId: id, storageKey: photoKey, declaredContentType: "image/png", declaredByteSize: 5, uploadedByUserId: buyerId },
      { homeId: id, storageKey: pendingKey, declaredContentType: "image/png", declaredByteSize: 5, uploadedByUserId: buyerId },
      { homeId: id, storageKey: originalKey, declaredContentType: "image/png", declaredByteSize: 5, uploadedByUserId: buyerId, completedAt: new Date() },
    ]);
    const del = vi.spyOn(store, "deleteMany");
    const callbacks: ((deadline?: number) => Promise<void>)[] = [];
    try {
      expect(await deleteHomes(buyerId, searchId, [id], (callback) => callbacks.push(callback))).toMatchObject({ ok: true, removed: [id] });
      expect(await getDb().select().from(homes)).toHaveLength(0);
      expect(del).not.toHaveBeenCalled();
      expect(callbacks).toHaveLength(1);
      await callbacks[0]();
      expect(del).toHaveBeenCalledExactlyOnceWith([photoKey, pendingKey], expect.any(AbortSignal));
    } finally { setBlobStoreForTests(null); }
  });

});
