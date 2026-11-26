import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSearchAction } from "../../app/searches/actions";
import { removeHomeAction } from "../../app/s/[searchId]/homes/[homeId]/actions";
import { getDb } from "../../lib/db/client";
import { memberships, searches } from "../../lib/db/schema";
import { isLocalPagePath } from "../../lib/native/bridge";
import { applyOfferAction } from "../../lib/offers/transition";
import { getHome, saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const appAgent = "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)";
function form(name: string) {
  const value = new FormData();
  value.set("name", name);
  return value;
}

describe("docs/specs/native-apps.md", () => {
  beforeEach(() => cache.revalidatePath.mockClear());

  it("returns Create search to the app without rendering a homes redirect", async () => {
    const { mailer } = await resetApp();
    const buyer = await signIn("buyer@example.com", mailer);
    testRequestHeaders.current.set("user-agent", appAgent);
    const data = form("Native search");
    data.set("href", "https://evil.test/steal");
    data.set("searchId", crypto.randomUUID());
    const result = await createSearchAction(null, data);
    const [created] = await getDb().select().from(searches).where(eq(searches.ownerUserId, buyer.userId));
    expect(result).toEqual({ ok: true, href: `/s/${created.id}` });
    expect(result.ok && isLocalPagePath(result.href)).toBe(true);
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([appAgent, "Mozilla/5.0 Safari/605.1.15", "RealtiApp/not-a-version"])(
    "preserves Remove home's checks and browser revalidation for %s", async agent => {
      const { mailer } = await resetApp();
      const buyer = await signIn("buyer@example.com", mailer);
      const search = await createSearch(buyer.userId, "Remove navigation");
      if (!search.ok) throw new Error(search.code);
      const saved = await saveHome(buyer.userId, search.searchId, { url: "https://example.com/remove-native" });
      if (!saved.ok) throw new Error(saved.code);
      testRequestHeaders.current.set("user-agent", agent);
      expect(await removeHomeAction(search.searchId, saved.homeId)).toEqual({ ok: true });
      expect(await getHome(buyer.userId, search.searchId, saved.homeId)).toEqual({ ok: false, code: "not_found" });
      expect(cache.revalidatePath).toHaveBeenCalledExactlyOnceWith(`/s/${search.searchId}`);
    },
  );

  it("keeps the browser Create search redirect", async () => {
    const { mailer } = await resetApp();
    await signIn("buyer@example.com", mailer);
    expect(await redirectPath(() => createSearchAction(null, form("Browser search")))).toMatch(/^\/s\/[0-9a-f-]{36}$/);
  });
  it.each([appAgent, "Mozilla/5.0 Safari/605.1.15"])("keeps mutation validation and authentication for %s", async agent => {
    const { mailer } = await resetApp();
    await signIn("buyer@example.com", mailer);
    testRequestHeaders.current.set("user-agent", agent);
    expect(await createSearchAction(null, form("  "))).toEqual({ ok: false, code: "validation", name: "  " });
    expect(await removeHomeAction("invalid", crypto.randomUUID())).toEqual({ ok: false, code: "not_found" });
    testRequestHeaders.current.delete("cookie");
    expect(await createSearchAction(null, form("No session"))).toEqual({ ok: false, code: "unauthenticated", name: "No session" });
    expect(await removeHomeAction(crypto.randomUUID(), crypto.randomUUID())).toEqual({ ok: false, code: "unauthenticated" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("never lets shell identification bypass removal membership, role or offer history", async () => {
    const { mailer } = await resetApp();
    const buyer = await signIn("buyer@example.com", mailer);
    const search = await createSearch(buyer.userId, "Protected removal");
    if (!search.ok) throw new Error(search.code);
    const saved = await saveHome(buyer.userId, search.searchId, { url: "https://example.com/protected-native" });
    if (!saved.ok) throw new Error(saved.code);
    for (const role of ["family", "realtor"] as const) {
      const member = await insertUser(`${role}@example.com`);
      await getDb().insert(memberships).values({ searchId: search.searchId, userId: member.id, role });
      await signIn(`${role}@example.com`, mailer);
      testRequestHeaders.current.set("user-agent", appAgent);
      expect(await removeHomeAction(search.searchId, saved.homeId)).toEqual({ ok: false, code: "forbidden" });
    }
    await signIn("outsider@example.com", mailer);
    testRequestHeaders.current.set("user-agent", appAgent);
    expect(await removeHomeAction(search.searchId, saved.homeId)).toEqual({ ok: false, code: "not_found" });
    await signIn("buyer@example.com", mailer);
    testRequestHeaders.current.set("user-agent", appAgent);
    expect((await applyOfferAction(buyer.userId, search.searchId, saved.homeId, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect((await applyOfferAction(buyer.userId, search.searchId, saved.homeId, "send")).ok).toBe(true);
    expect(await removeHomeAction(search.searchId, saved.homeId)).toEqual({ ok: false, code: "offer_history_exists" });
    expect((await getHome(buyer.userId, search.searchId, saved.homeId)).ok).toBe(true);
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([appAgent, "Mozilla/5.0 Safari/605.1.15"])("keeps the search cap error for %s", async agent => {
    const { mailer } = await resetApp();
    const buyer = await signIn("buyer@example.com", mailer);
    testRequestHeaders.current.set("user-agent", agent);
    for (let i = 0; i < 5; i++) expect((await createSearch(buyer.userId, `Search ${i}`)).ok).toBe(true);
    expect(await createSearchAction(null, form("Sixth search"))).toEqual({ ok: false, code: "search_cap", name: "Sixth search" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

});
