import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { createSearchAction } from "../../app/searches/actions";
import { getDb } from "../../lib/db/client";
import { memberships, searches } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { saveHome } from "../../lib/homes/commands";
import { setDisplayName } from "../../lib/members";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

const dogwoodImage = "https://photos.zillowstatic.com/fp/switcher-dogwood-cc_ft_960.jpg";

async function renderHome() {
  return renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
}

// One card per search, keyed by its link.
function cards(html: string) {
  return new Map(
    elements(html, "li").map((card) => [links(card.html)[0]?.href ?? "", card] as const),
  );
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let bea: { id: string };
  let rae: { id: string };
  let lake: string;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
    bea = await insertUser("buyer@example.com");
    rae = await insertUser("realtor@example.com");
    await setDisplayName(bea.id, "Bea");
    await setDisplayName(rae.id, "Rae Ortiz");
    const created = await createSearch(bea.id, "Lake Norman search");
    if (!created.ok) throw new Error(created.code);
    lake = created.searchId;
    await getDb().insert(memberships).values({ searchId: lake, userId: rae.id, role: "realtor" });
    const older = await saveHome(bea.id, lake, {
      url: "https://www.zillow.com/homedetails/907-Old-Mill-Ct/1111_zpid/",
      facts: { addressLine: "907 Old Mill Ct" },
    });
    const newest = await saveHome(bea.id, lake, {
      url: "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd/2222_zpid/",
      facts: { addressLine: "118 Dogwood Hollow Rd" },
      imageUrl: dogwoodImage,
    });
    if (!older.ok || !newest.ok) throw new Error("homes");
    expect((await applyOfferAction(bea.id, lake, newest.homeId, "create", { offerPriceCents: 100 })).ok).toBe(true);
    expect((await applyOfferAction(bea.id, lake, newest.homeId, "send")).ok).toBe(true);
  });

  it("shows a realtor with no search of their own the create form above their search cards", async () => {
    await signIn("realtor@example.com", mailer);
    const html = await renderHome();
    expect(html).not.toContain('class="legacy');
    expect(elements(html, "h1")[0]?.text).toBe("Your searches");
    expect(textContent(html)).toContain("Start your own search");
    expect(elements(html, "label").map((label) => label.text)).toEqual(["Search name"]);
    expect(buttonNames(html)).toContain("Create search");
    expect(html.indexOf("Create search")).toBeLessThan(html.indexOf(`href="/s/${lake}"`));

    const card = cards(html).get(`/s/${lake}`);
    expect(card?.name).toContain("Lake Norman search");
    expect(card?.text).toContain("Buyer's agent · 2 homes");
    // The realtor is who a sent request waits on.
    expect(card?.text).toContain("1 waiting on you");
    // The first home with a picture.
    expect(card?.html).toContain(`src="${dogwoodImage}"`);
  });

  it("lists an owner's searches without the create form, with each search's realtor", async () => {
    const pat = await insertUser("partner@example.com");
    const asheville = await createSearch(pat.id, "Asheville cabins");
    if (!asheville.ok) throw new Error(asheville.code);
    await getDb().insert(memberships).values({ searchId: asheville.searchId, userId: bea.id, role: "partner" });

    await signIn("buyer@example.com", mailer);
    const html = await renderHome();
    expect(elements(html, "h1")[0]?.text).toBe("Your searches");
    expect(html).not.toContain("Create search");
    expect(html).not.toContain("Search name");
    const byLink = cards(html);
    expect(byLink.get(`/s/${lake}`)?.text).toContain("Buyer · 2 homes");
    expect(byLink.get(`/s/${lake}`)?.text).toContain("1 waiting on Rae");
    const other = byLink.get(`/s/${asheville.searchId}`);
    expect(other?.text).toContain("Partner · No homes yet");
    // Nothing is waiting there, and that search has no realtor.
    expect(other?.text).not.toContain("waiting on");
  });

  it("leaves the waiting count off a family member's card", async () => {
    const gran = await insertUser("family@example.com");
    await getDb().insert(memberships).values({ searchId: lake, userId: gran.id, role: "family" });
    await signIn("family@example.com", mailer);
    const card = cards(await renderHome()).get(`/s/${lake}`);
    expect(card?.text).toContain("Family/friend · 2 homes");
    expect(card?.text).not.toContain("waiting on");
  });

  it("starts with the create form when someone is in no search", async () => {
    await signIn("newcomer@example.com", mailer);
    const html = await renderHome();
    expect(elements(html, "h1")[0]?.text).toBe("Start a search");
    expect(buttonNames(html)).toEqual(["Your account, newcomer", "Create search"]);
    expect(elements(html, "li")).toHaveLength(0);
  });

  it("creates a search through an action that keeps the name on an error", async () => {
    const newcomer = await signIn("newcomer@example.com", mailer);
    expect(await createSearchAction(null, form({ name: "   " }))).toEqual({ ok: false, code: "validation", name: "   " });
    const long = "x".repeat(81);
    expect(await createSearchAction(null, form({ name: long }))).toEqual({ ok: false, code: "validation", name: long });
    const path = await redirectPath(() => createSearchAction(null, form({ name: " Asheville " })));
    const [made] = await getDb().select().from(searches).where(eq(searches.ownerUserId, newcomer.userId));
    expect(made?.name).toBe("Asheville");
    expect(path).toBe(`/s/${made?.id}`);
    for (const name of ["Two", "Three", "Four", "Five"]) expect(await createSearch(newcomer.userId, name)).toMatchObject({ ok: true });
    expect(await createSearchAction(null, form({ name: "Another" }))).toEqual({
      ok: false,
      code: "search_cap",
      name: "Another",
    });
  });
});
