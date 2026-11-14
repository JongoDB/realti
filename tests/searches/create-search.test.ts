import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import SearchPage from "../../app/s/[searchId]/page";
import { requireMember } from "../../lib/authz";
import { listCopy } from "../../lib/copy/list";
import { getDb } from "../../lib/db/client";
import { memberships, searches } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

// The empty list copy from docs/specs/ui-overhaul.md § Copy.
const emptyListTitle = "No homes yet";
const emptyListSentence = "Paste a link from Zillow, Redfin, or Realtor.com to add the first one.";

describe("docs/specs/shared-search.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("renders the empty homes list for a signed-in buyer with zero homes", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "First search");
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const page = await SearchPage({
      params: Promise.resolve({ searchId: created.searchId }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);

    expect(listCopy.empty.title).toBe(emptyListTitle);
    expect(listCopy.empty.body).toBe(emptyListSentence);
    expect(html).toContain(emptyListTitle);
    expect(html).toContain(emptyListSentence);
  });

  it("creates a search and the buyer membership, trimming the name", async () => {
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "  Oak Street  ");
    expect(created).toMatchObject({ ok: true });
    if (!created.ok) return;

    const db = getDb();
    const [search] = await db.select().from(searches).where(eq(searches.id, created.searchId));
    const [membership] = await db
      .select()
      .from(memberships)
      .where(eq(memberships.searchId, created.searchId));

    expect(search?.name).toBe("Oak Street");
    expect(search?.ownerUserId).toBe(buyer.id);
    expect(membership?.userId).toBe(search?.ownerUserId);
    expect(membership?.role).toBe("buyer");
    expect(membership?.removedAt).toBeNull();
  });

  it("rejects a whitespace-only name and a name longer than 80 characters", async () => {
    const buyer = await insertUser("buyer@example.com");
    expect(await createSearch(buyer.id, " \n\t ")).toEqual({ ok: false, code: "validation" });
    expect(await createSearch(buyer.id, "a".repeat(81))).toEqual({
      ok: false,
      code: "validation",
    });
    expect(await createSearch(buyer.id, `  ${"a".repeat(80)}  `)).toMatchObject({ ok: true });

    const db = getDb();
    const rows = await db.select().from(searches).where(eq(searches.ownerUserId, buyer.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("a".repeat(80));
  });

  it("returns search_cap only when the user already owns five", async () => {
    const buyer = await insertUser("buyer@example.com");
    const first = await createSearch(buyer.id, "One");
    expect(first.ok).toBe(true);
    for (const name of ["Two", "Three", "Four", "Five"]) expect(await createSearch(buyer.id, name)).toMatchObject({ ok: true });
    expect(await createSearch(buyer.id, "Six")).toEqual({
      ok: false,
      code: "search_cap",
    });

    const db = getDb();
    const rows = await db.select().from(searches).where(eq(searches.ownerUserId, buyer.id));
    const memberRows = await db.select().from(memberships).where(eq(memberships.userId, buyer.id));
    expect(rows).toHaveLength(5);
    expect(memberRows).toHaveLength(5);
  });

  it("requireMember returns unauthenticated, not_found, and forbidden", async () => {
    const buyer = await insertUser("buyer@example.com");
    const stranger = await insertUser("stranger@example.com");
    const created = await createSearch(buyer.id, "Owned");
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await requireMember(null, created.searchId)).toEqual({
      ok: false,
      code: "unauthenticated",
    });
    expect(await requireMember(stranger.id, created.searchId)).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await requireMember(buyer.id, crypto.randomUUID())).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await requireMember(buyer.id, created.searchId, ["realtor"])).toEqual({
      ok: false,
      code: "forbidden",
    });

    const member = await requireMember(buyer.id, created.searchId);
    expect(member).toMatchObject({
      ok: true,
      userId: buyer.id,
      searchId: created.searchId,
      role: "buyer",
    });
  });

  it("redirects a signed-out home page to login without the create-search form", async () => {
    setTestRequestHeaders(new Headers());
    const path = await redirectPath(() => HomePage({ searchParams: Promise.resolve({}) }));
    expect(path).toBe("/login");
  });

  it("shows the create-search form when the signed-in user owns no search", async () => {
    const { mailer } = await resetApp();
    await signIn("buyer@example.com", mailer);
    const page = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("Search name");
    expect(html).not.toContain(emptyListSentence);
  });

  it("redirects a signed-in owner to the search they own", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    const created = await createSearch(userId, "Owned");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const path = await redirectPath(() => HomePage({ searchParams: Promise.resolve({}) }));
    expect(path).toBe(`/s/${created.searchId}`);
  });
});
