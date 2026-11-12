import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import SearchPage from "../../app/s/[searchId]/page";
import { getDb } from "../../lib/db/client";
import { homes, memberships, photos, user } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp, insertUser } from "../helpers/db";
import { elements, links, textContent, type Element } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";
import { seedRichHousehold, type SessionCookie } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

function useCookie(cookie: SessionCookie) {
  setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
}

async function renderList(searchId: string, query: Record<string, string> = {}) {
  return renderToStaticMarkup(
    await SearchPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve(query) }),
  );
}

// The street on each card, in the order the list shows them.
function cardStreets(html: string) {
  return elements(html, "article").map((card) => card.attrs["aria-label"]);
}

function card(html: string, street: string): Element {
  const found = elements(html, "article").find((item) => item.attrs["aria-label"] === street);
  if (!found) throw new Error(`no card for ${street}`);
  return found;
}

function buttons(html: string) {
  return elements(html, "button");
}

function chips(html: string) {
  return buttons(html)
    .filter((button) => button.attrs["aria-pressed"] !== undefined && button.attrs["data-slot"] === "pile-chip")
    .map((button) => `${button.name}${button.attrs["aria-pressed"] === "true" ? " (pressed)" : ""}`);
}

// The Get started card's steps, as a screen reader reads them.
function steps(html: string) {
  const getStarted = elements(html, "section").find((item) => elements(item.html, "h2")[0]?.text === "Get started");
  if (!getStarted) throw new Error("no Get started card");
  return elements(getStarted.html, "li").map((item) => item.name);
}

function main(html: string) {
  const found = elements(html, "main")[0];
  if (!found) throw new Error("no main");
  return found;
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("homes list for the rich household", () => {
    let rich: Rich;

    beforeEach(async () => {
      await resetApp();
      rich = await seedRichHousehold();
    });

    it("drops the legacy wrapper and the old list UI", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      expect(elements(html, "main")[0]?.attrs.class).not.toContain("legacy");
      for (const old of ["Match", "Not scored", "Added by", "Expand homes", "Collapse homes", "<details", "View on"]) {
        expect(html).not.toContain(old);
      }
    });

    it("heads the page with the switcher, the title, and the saved and waiting counts", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      expect(elements(html, "h1").map((heading) => heading.text)).toEqual(["Homes"]);
      const text = main(html).text;
      expect(text).toContain("4 saved");
      expect(text).toContain("4 saved. 2 are waiting on your vote.");
      // Bea owns this search and is in no other, so "/" would send her straight back: plain text.
      expect(text).toContain("Lake Norman search");
      expect(links(html).filter((link) => link.href === "/")).toEqual([]);

      useCookie(rich.cookies.partner);
      const partner = await renderList(rich.searchId);
      expect(links(partner)).toContainEqual({ name: "Switch search, current: Lake Norman search", href: "/" });
    });

    it("has a search field, Filters, sort, and the pile chips with counts", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      expect(html).toContain('placeholder="Address, city, or ZIP"');
      expect(html).toMatch(/<input[^>]*type="search"[^>]*name="q"/);
      expect(main(html).html).toContain("Search homes");
      const names = buttons(html).map((button) => button.name);
      expect(names).toContain("Filters");
      expect(names.filter((name) => name === "Sort, Best fit first")).toHaveLength(2);
      expect(chips(html)).toEqual([
        "All 4 (pressed)",
        "Your turn 2",
        "Worth a look 2",
        "Check these 1",
        "Ruled out 1",
      ]);
      expect(main(html).text).toContain("4 homes");
    });

    it("orders the cards best fit first and shows each card's facts", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      expect(cardStreets(html)).toEqual(["2210 Brantley Rd", "118 Dogwood Hollow Rd", "42 Saddle Creek Ln", "907 Old Mill Ct"]);

      const dogwood = card(html, "118 Dogwood Hollow Rd");
      expect(links(dogwood.html)[0]).toEqual({
        name: "118 Dogwood Hollow Rd, Mooresville, NC 28115",
        href: `/s/${rich.searchId}/homes/${rich.homes.dogwood}`,
      });
      for (const fact of ["For sale", "$515,000", "7 of 7 fit", "4 bd", "3 ba", "3,180 sqft", "2.1 ac", "2 yes, 1 maybe"]) {
        expect(dogwood.text).toContain(fact);
      }
      expect(dogwood.html).toContain(`src="${rich.images.dogwood}"`);
      expect(dogwood.text).toContain("Image via Zillow");
      expect(dogwood.text).toContain("4 comments");
      expect(dogwood.text).not.toContain("Your turn");
      // Dogwood has six listing photos to step through (docs/specs/listing-gallery.md).
      expect(buttons(dogwood.html).map((button) => button.name)).toEqual([
        "Previous photo",
        "Next photo",
        "More actions for 118 Dogwood Hollow Rd",
      ]);
      expect(buttons(dogwood.html)[2]?.attrs["aria-haspopup"]).toBe("menu");

      const saddle = card(html, "42 Saddle Creek Ln");
      expect(saddle.text).toContain("6 of 7 fit");
      expect(saddle.text).toContain("1 yes, 1 maybe");
      expect(saddle.text).toContain("Image via Redfin");
    });

    it("asks for the viewer's vote on the cards they haven't voted on", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      const brantley = card(html, "2210 Brantley Rd");
      expect(brantley.text).toContain("Your turn to vote");
      expect(brantley.text).toContain("No votes yet");
      // The desktop card says so with a pill instead of buttons.
      expect(brantley.text).toContain("Your turn");
      const groups = [...brantley.html.matchAll(/role="group" aria-label="([^"]*)"/g)].map((group) => group[1]);
      // The card's photos are a group too (docs/specs/listing-gallery.md); the vote buttons follow.
      expect(groups).toEqual(["Photos of 2210 Brantley Rd", "Vote on 2210 Brantley Rd"]);
      const votes = buttons(brantley.html).filter((button) => button.attrs["aria-pressed"] !== undefined);
      expect(votes.map((button) => [button.name, button.attrs["aria-pressed"]])).toEqual([
        ["Yes", "false"],
        ["Maybe", "false"],
        ["No", "false"],
      ]);

      const dogwood = card(html, "118 Dogwood Hollow Rd");
      expect(buttons(dogwood.html).filter((button) => button.attrs["aria-pressed"] !== undefined)).toEqual([]);
    });

    it("shows a ruled-out home's miss and the placeholder for a home with no image", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      const mill = card(html, "907 Old Mill Ct");
      expect(mill.text).toContain("Pending");
      expect(mill.text).toContain("Misses 1 of 7");
      expect(mill.text).toContain("Lot is under 1 acre");
      expect(mill.text).toContain("Ruled out: lot is under 1 acre");
      expect(mill.text).toContain("1 maybe, 1 no");
      // A card has no way to add a photo, so its placeholder doesn't ask for one; the home page does.
      expect(mill.text).toContain("No photo yet.");
      expect(mill.text).not.toContain("Add a photo you took.");
      expect(mill.html).not.toContain("<img");
    });

    it("rails the brief as chips and each person with what they have left to vote on", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      const rail = elements(html, "aside").find((item) => item.attrs["aria-label"] === "Household");
      if (!rail) throw new Error("no rail");
      expect(elements(rail.html, "h2").map((heading) => heading.text)).toEqual(["Your brief", "People"]);
      expect(elements(rail.html, "li").map((item) => item.name)).toEqual([
        "Up to $600k",
        "3+ beds",
        "2+ baths",
        "1,700+ sqft",
        "1+ acre",
        "2-car garage",
        "Single family",
        "Bea buyer 2 to vote",
        "Pat partner 1 to vote",
        "Gran family 4 to vote",
        "Rae buyer's agent 2 to vote",
      ]);
      expect(links(rail.html)).toEqual([
        { name: "Edit brief", href: `/s/${rich.searchId}/criteria` },
        { name: "Invite someone", href: `/s/${rich.searchId}/members` },
      ]);
      // Every step is done, so there is no Get started card.
      expect(html).not.toContain("Get started");
    });

    it("names people by first name, or by the email's local part when they have no display name", async () => {
      await getDb().update(user).set({ name: null, email: "pat.kim@example.com" }).where(eq(user.id, rich.users.partner));
      await getDb().update(user).set({ name: "Rae Ortiz" }).where(eq(user.id, rich.users.realtor));
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId);
      const rail = elements(html, "aside").find((item) => item.attrs["aria-label"] === "Household");
      if (!rail) throw new Error("no rail");
      expect(elements(rail.html, "li").map((item) => item.name)).toEqual(
        expect.arrayContaining(["pat.kim partner 1 to vote", "Rae buyer's agent 2 to vote"]),
      );
      expect(card(html, "118 Dogwood Hollow Rd").text).toContain("pat.kim voted yes");
      expect(html).not.toContain("@example.com");
    });

    it("gives the realtor the same list without the buyer's tools", async () => {
      useCookie(rich.cookies.realtor);
      const html = await renderList(rich.searchId);
      expect(main(html).text).toContain("4 saved. 2 are waiting on your vote.");
      expect(chips(html)).toContain("Your turn 2");
      const rail = elements(html, "aside").find((item) => item.attrs["aria-label"] === "Household");
      expect(elements(rail?.html ?? "", "h2").map((heading) => heading.text)).toEqual(["The brief", "People"]);
      expect(links(rail?.html ?? "")).toEqual([{ name: "See brief", href: `/s/${rich.searchId}/criteria` }]);
      const mill = card(html, "907 Old Mill Ct");
      expect(mill.text).toContain("No photo yet.");
      expect(mill.text).not.toContain("Add a photo you took.");
    });

    it("keeps the pile, the sort, the search, and the filters in the URL", async () => {
      useCookie(rich.cookies.buyer);
      const turn = await renderList(rich.searchId, { view: "turn" });
      expect(chips(turn)).toContain("Your turn 2 (pressed)");
      expect(cardStreets(turn)).toEqual(["2210 Brantley Rd", "42 Saddle Creek Ln"]);
      expect(main(turn).text).toContain("2 homes");

      const cheap = await renderList(rich.searchId, { sort: "price-asc" });
      expect(cardStreets(cheap)).toEqual(["2210 Brantley Rd", "907 Old Mill Ct", "42 Saddle Creek Ln", "118 Dogwood Hollow Rd"]);
      expect(buttons(cheap).map((button) => button.name)).toContain("Sort, Price low to high");

      const pending = await renderList(rich.searchId, { status: "pending" });
      expect(cardStreets(pending)).toEqual(["907 Old Mill Ct"]);
      expect(buttons(pending).map((button) => button.name)).toContain("Filters, 1 active");

      const found = await renderList(rich.searchId, { q: "saddle" });
      expect(cardStreets(found)).toEqual(["42 Saddle Creek Ln"]);
      expect(found).toContain('value="saddle"');

      // A value the list can't use is dropped, never shown as a code.
      const junk = await renderList(rich.searchId, { match: "nope", view: "nope", sort: "nope", minBeds: "lots" });
      expect(cardStreets(junk)).toHaveLength(4);
      expect(junk).not.toContain("validation");
    });

    it("groups the cards under headings when a group is chosen", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId, { group: "city" });
      // The four city headings, then the rail's.
      expect(elements(main(html).html, "h2").map((heading) => heading.text)).toEqual([
        "China Grove",
        "Mooresville",
        "Salisbury",
        "Concord",
        "Your brief",
        "People",
      ]);
    });

    it("says when nothing matches, with a way to clear the filters", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId, { q: "zzzz" });
      expect(cardStreets(html)).toEqual([]);
      expect(main(html).text).toContain("No homes match these filters");
      expect(buttons(html).map((button) => button.name)).toContain("Clear filters");
    });

    it("shows the result of a pasted list of links", async () => {
      useCookie(rich.cookies.buyer);
      const html = await renderList(rich.searchId, { list: "2 added. 0 already saved." });
      const status = elements(html, "p").find((item) => item.attrs.role === "status");
      expect(status?.text).toBe("2 added. 0 already saved.");
    });
  });

  describe("homes list for a new search", () => {
    async function newSearch() {
      const { mailer } = await resetApp();
      const session = await signIn("bea@example.com", mailer);
      const created = await createSearch(session.userId, "Lake Norman search");
      if (!created.ok) throw new Error(created.code);
      const { getDb: db } = await import("../../lib/db/client");
      const { user } = await import("../../lib/db/schema");
      const { eq } = await import("drizzle-orm");
      await db().update(user).set({ name: "Bea Buyer" }).where(eq(user.id, session.userId));
      return { mailer, buyerId: session.userId, searchId: created.searchId };
    }

    it("greets the buyer with Get started and the empty list", async () => {
      const { searchId } = await newSearch();
      const html = await renderList(searchId);
      const body = main(html);
      expect(body.text).toContain("0 saved");
      expect(steps(html)).toEqual([
        "Add a home Paste a link from Zillow, Redfin, or Realtor.com.",
        "Set your brief Every home is scored against it.",
        "Invite your household and buyer's agent They vote and comment with you.",
      ]);
      expect(buttons(html).map((button) => button.name)).toContain("Hide Get started");
      expect(body.text).toContain("No homes yet");
      expect(body.text).toContain("Paste a link from Zillow, Redfin, or Realtor.com to add the first one.");
      expect(body.html).toMatch(/data-slot="empty-state" data-variant="card"/);
      expect(links(body.html)).toContainEqual({ name: "Add home", href: `/s/${searchId}/homes/new` });
      // Nothing to search or sort yet.
      expect(html).not.toContain('placeholder="Address, city, or ZIP"');
      expect(chips(html)).toEqual([]);
    });

    // docs/specs/family-role.md: family can add a home, so they get the household's empty state.
    it("gives family the same empty list and Add home as the household", async () => {
      const { mailer, searchId, buyerId } = await newSearch();
      const family = await insertUser("gran@example.com");
      await getDb().insert(memberships).values({ searchId, userId: family.id, role: "family" });
      expect(buyerId).toBeTruthy();
      await signIn("gran@example.com", mailer);
      const html = await renderList(searchId);
      const body = main(html);
      expect(body.text).toContain("No homes yet");
      expect(body.text).toContain("Paste a link from Zillow, Redfin, or Realtor.com to add the first one.");
      expect(body.text).not.toContain("will add homes here");
      expect(body.text).not.toContain("Get started");
      expect(links(body.html)).toContainEqual({ name: "Add home", href: `/s/${searchId}/homes/new` });
    });

    // docs/specs/decision-room.md: the brief on screen scores every home. Until Save brief it is the
    // starter, on the list as on the home page and the Brief page.
    it("scores an unsaved search against the starter brief, as the home page does", async () => {
      const { searchId, buyerId } = await newSearch();
      const saved = await saveHome(buyerId, searchId, {
        url: "https://www.zillow.com/homedetails/227-S-Hague-Ave-Columbus-OH-43204/33848330_zpid/",
        facts: { addressLine: "227 S Hague Ave", city: "Columbus", state: "OH", beds: 3, baths: 1, lotSqft: 4356, priceCents: 16_490_000 },
      });
      if (!saved.ok) throw new Error(saved.code);
      const html = await renderList(searchId);
      expect(chips(html)).toEqual(["All 1 (pressed)", "Your turn 1", "Worth a look 0", "Check these 0", "Ruled out 1"]);
      const hague = card(html, "227 S Hague Ave");
      expect(hague.text).toContain("$164,900");
      expect(hague.text).toContain("Misses 2 of 7");
      expect(hague.text).toContain("Ruled out: fewer than 2 baths");

      // The home page reads the same fit.
      const detail = renderToStaticMarkup(
        await HomeDetailPage({
          params: Promise.resolve({ searchId, homeId: saved.homeId }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(textContent(detail)).toContain("Fits your brief 2 of 7");

      // Set your brief stays open until the buyer saves one.
      expect(steps(html).slice(0, 2)).toEqual([
        "Add a home (done) Paste a link from Zillow, Redfin, or Realtor.com.",
        "Set your brief Every home is scored against it.",
      ]);
      const rail = elements(html, "aside").find((item) => item.attrs["aria-label"] === "Household");
      expect(rail?.text).toContain("Up to $600k");
      expect(rail?.text).toContain("Starter brief. Review and save it to make it yours.");
      expect(rail?.text).not.toContain("No brief yet.");
      expect(links(rail?.html ?? "")).toContainEqual({ name: "Review brief", href: `/s/${searchId}/criteria` });
    });
  });
});

describe("docs/specs/listing-gallery.md § Backfill", () => {
  let rich: Rich;

  // useCookie reads as a React hook to the linter, so these set the headers directly.
  const as = (cookie: SessionCookie) => setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
  });

  // Old Mill was saved before Realti kept listing photos; the other three were read with theirs.
  it("offers the household Get listing photos for homes whose gallery was never read", async () => {
    for (const role of ["buyer", "partner"] as const) {
      as(rich.cookies[role]);
      const html = await renderList(rich.searchId);
      expect(main(html).text, role).toContain("1 home is missing listing photos.");
      expect(buttons(html).map((button) => button.name), role).toContain("Get listing photos");
    }
    for (const role of ["realtor", "family"] as const) {
      as(rich.cookies[role]);
      const html = await renderList(rich.searchId);
      expect(main(html).text, role).not.toContain("missing listing photos");
      expect(buttons(html).map((button) => button.name), role).not.toContain("Get listing photos");
    }
  });

  it("counts a home with the household's own photo, and not one read with no photos", async () => {
    await getDb().insert(photos).values({
      homeId: rich.homes.mill,
      storageKey: "photos/mill.webp",
      contentType: "image/webp",
      byteSize: 10,
      position: 0,
      uploadedByUserId: rich.users.buyer,
    });
    await getDb().update(homes).set({ listingPhotoUrls: null }).where(eq(homes.id, rich.homes.dogwood));
    as(rich.cookies.buyer);
    expect(main(await renderList(rich.searchId)).text).toContain("2 homes are missing listing photos.");

    await getDb().update(homes).set({ listingPhotoUrls: [] }).where(eq(homes.id, rich.homes.mill));
    await getDb().update(homes).set({ listingPhotoUrls: [rich.images.dogwood] }).where(eq(homes.id, rich.homes.dogwood));
    const html = await renderList(rich.searchId);
    expect(main(html).text).not.toContain("missing listing photos");
    expect(buttons(html).map((button) => button.name)).not.toContain("Get listing photos");
  });
});
