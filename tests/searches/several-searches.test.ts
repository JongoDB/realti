import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import NewSearchPage from "../../app/searches/new/page";
import { getDb } from "../../lib/db/client";
import { memberships, plans, searches } from "../../lib/db/schema";
import { listSearchSwitcher, redirectsHome } from "../../lib/searches/switcher";
import { redirectPath } from "../helpers/redirect";
import { setTestRequestHeaders } from "../helpers/request-headers";
import HomePage from "../../app/page";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

describe("docs/specs/search-management.md", () => {
  it("An owner creates a second search, sees both on /, and the sixth returns search_cap.", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    expect(await createSearch(userId, "Lake search")).toMatchObject({ ok: true });
    expect(await createSearch(userId, "City search")).toMatchObject({ ok: true });
    const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Lake search");
    expect(html).toContain("City search");
    expect(html).toContain('href="/searches/new"');
    for (const name of ["Third", "Fourth", "Fifth"]) {
      expect(await createSearch(userId, name)).toMatchObject({ ok: true });
    }
    expect(await createSearch(userId, "Sixth")).toEqual({ ok: false, code: "search_cap" });
  });
  it("owns none keeps creation; one owned membership redirects except after leaving", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const other = await insertUser("other@example.com");
    const shared = await createSearch(other.id, "Shared household");
    if (!shared.ok) throw new Error(shared.code);
    await getDb().insert(memberships).values({ userId, searchId: shared.searchId, role: "realtor" });
    const html = renderToStaticMarkup(await HomePage({}));
    expect(html).toContain("Create search");
    expect(html).toContain("Shared by other");
    expect(redirectsHome((await listSearchSwitcher(userId)).rows)).toBe(false);
    await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, userId));
    const owned = await createSearch(userId, "Mine");
    if (!owned.ok) throw new Error(owned.code);
    expect(await redirectPath(() => HomePage({}))).toBe(`/s/${owned.searchId}`);
    expect(renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({ left: "1" }) }))).toContain("Mine");
  });

  it("sorts owned by search creation and shared by original join date, breaks ties by id, and omits removed memberships", async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const other = await insertUser("other@example.com");
    const made: string[] = [];
    for (const [actor, name] of [[buyer.id, "Old owned"], [buyer.id, "New owned"], [other.id, "Old shared"], [other.id, "New shared"], [other.id, "Removed"]]) {
      const r = await createSearch(actor, name);
      if (!r.ok) throw new Error(r.code);
      made.push(r.searchId);
    }
    const [oldOwned, newOwned, oldShared, newShared, removed] = made;
    await getDb().update(searches).set({ createdAt: new Date("2026-01-01") }).where(eq(searches.id, oldOwned));
    for (const [searchId, date, removedAt] of [[oldShared, "2026-01-01", null], [newShared, "2026-02-01", null], [removed, "2026-03-01", new Date()]] as const) {
      await getDb().insert(memberships).values({ userId: buyer.id, searchId, role: "partner", createdAt: new Date(date), removedAt });
    }
    const data = await listSearchSwitcher(buyer.id);
    expect(data.ownedCount).toBe(2);
    expect(data.rows.map(row => row.searchId)).toEqual([newOwned, oldOwned, newShared, oldShared]);
    await getDb().update(searches).set({ createdAt: new Date("2026-01-01") }).where(eq(searches.ownerUserId, buyer.id));
    expect((await listSearchSwitcher(buyer.id)).rows.slice(0, 2).map(row => row.searchId)).toEqual([oldOwned, newOwned].sort());
  });

  it("creates in the supplied transaction and rolls back the search, membership and Plan together", async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    await expect(getDb().transaction(async tx => {
      expect(await createSearch(buyer.id, "Rollback", tx)).toMatchObject({ ok: true });
      throw new Error("abort onboarding");
    })).rejects.toThrow("abort onboarding");
    expect(await getDb().select().from(searches)).toEqual([]);
    expect(await getDb().select().from(memberships)).toEqual([]);
    expect(await getDb().select().from(plans)).toEqual([]);
    expect(await createSearch(null, " ")).toEqual({ ok: false, code: "unauthenticated" });
  });

  it("New search requires a session and shows the cap with no form on both creation screens", async () => {
    const { mailer } = await resetApp();
    setTestRequestHeaders(new Headers());
    expect(await redirectPath(NewSearchPage)).toBe("/login?callbackUrl=/searches/new");
    const { userId } = await signIn("buyer@example.com", mailer);
    expect(renderToStaticMarkup(await NewSearchPage())).toContain("Search name");
    for (let i = 0; i < 5; i++) expect(await createSearch(userId, `Search ${i}`)).toMatchObject({ ok: true });
    for (const tree of [await NewSearchPage(), await HomePage({})]) {
      const html = renderToStaticMarkup(tree);
      expect(html).toContain("You own 5 searches, the most one person can own. Rename one you no longer use.");
      expect(html).not.toContain('id="search-name"');
      expect(html).not.toContain('href="/searches/new"');
    }
    expect(await createSearch(userId, " ")).toEqual({ ok: false, code: "validation" });
  });

});
