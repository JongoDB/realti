import { eq } from "drizzle-orm";
import { after } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { removeHomesAction } from "../../app/s/[searchId]/homes/actions";
import { getDb } from "../../lib/db/client";
import { photos } from "../../lib/db/schema";
import { getHome, saveHome } from "../../lib/homes/commands";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

describe("docs/specs/search-management.md", () => {
  beforeEach(() => { cache.revalidatePath.mockClear(); vi.mocked(after).mockClear(); });
  it("returns counts and the revalidated list before its after callback deletes photo files", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const search = await createSearch(userId, "Batch action");
    if (!search.ok) throw new Error(search.code);
    const saved = await saveHome(userId, search.searchId, { url: "https://example.com/action" });
    if (!saved.ok) throw new Error(saved.code);
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    const key = `homes/${saved.homeId}/photo`;
    await store.put(key, new Uint8Array([1]), "image/webp");
    await getDb().insert(photos).values({ homeId: saved.homeId, storageKey: key, contentType: "image/webp", byteSize: 1, position: 0, uploadedByUserId: userId });
    try {
      const missing = crypto.randomUUID();
      expect(await removeHomesAction(search.searchId, [saved.homeId, missing])).toEqual({ ok: true, removed: 1, kept: 0, missing: 1 });
      expect(await getHome(userId, search.searchId, saved.homeId)).toEqual({ ok: false, code: "not_found" });
      expect(cache.revalidatePath).toHaveBeenCalledExactlyOnceWith(`/s/${search.searchId}`);
      expect(store.objects.has(key)).toBe(true);
      expect(after).toHaveBeenCalledOnce();
      const callback = vi.mocked(after).mock.calls[0][0];
      if (typeof callback !== "function") throw new Error("expected callback");
      await callback();
      expect(store.objects.has(key)).toBe(false);
      expect(await getDb().select().from(photos).where(eq(photos.homeId, saved.homeId))).toHaveLength(0);
    } finally { setBlobStoreForTests(null); }
  });
});
