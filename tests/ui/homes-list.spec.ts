import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { listHomes } from "../../lib/homes/commands";
import { appOrigin } from "./env.mjs";
import {
  seedEmptyList,
  seedMockupList,
  seedNoBriefList,
  serveListImages,
  signInAs,
  type RichHousehold,
} from "./seed-list";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

function cards(page: Page) {
  return page.getByRole("main").getByRole("article");
}

function card(page: Page, street: string) {
  return page.getByRole("article", { name: street, exact: true });
}

async function cardStreets(page: Page) {
  return cards(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
}

function chip(page: Page, name: RegExp) {
  return page.getByRole("group", { name: "Show" }).getByRole("button", { name });
}

function toast(page: Page, text: string) {
  return page.locator("[data-sonner-toast]").filter({ hasText: text });
}

async function blocking(page: Page, include?: string) {
  const builder = new AxeBuilder({ page });
  if (include) builder.include(include);
  const results = await builder.analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

// Waits out enter animations, so axe and screenshots see settled colors.
async function settled(locator: Locator) {
  await locator.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}

async function openList(page: Page, rich: RichHousehold, query = "") {
  await page.goto(`/s/${rich.searchId}${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Homes" })).toBeVisible();
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let rich: RichHousehold;
  let outbound: string[];

  test.beforeEach(async ({ page }) => {
    outbound = await serveListImages(page);
  });

  test.afterEach(() => {
    expect(outbound).toEqual([]);
  });

  test.describe("with the mockup household", () => {
    test.beforeEach(async ({ context }) => {
      rich = await seedMockupList();
      await signInAs(context, rich.cookies.buyer);
    });

    test("phone cards show the image, price, fit, stats, address, and verdict", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      await expect(page.getByRole("main").getByText("Lake Norman search", { exact: true })).toBeVisible();
      await expect(page.getByRole("main").getByText("4 saved", { exact: true })).toBeVisible();
      expect(await cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "2210 Brantley Rd", "42 Saddle Creek Ln", "907 Old Mill Ct"]);

      const dogwood = card(page, "118 Dogwood Hollow Rd");
      for (const text of ["For sale", "$515,000", "7 of 7 fit", "2 yes, 1 maybe", "Image via Zillow"]) {
        await expect(dogwood.getByText(text, { exact: true })).toBeVisible();
      }
      await expect(dogwood.getByText("118 Dogwood Hollow Rd, Mooresville, NC 28115")).toBeVisible();
      await expect(dogwood.locator('[data-slot="stat-line"]')).toHaveText("4 bd3 ba3,180 sqft2.1 ac");
      await expect(dogwood.getByText("4 comments")).toBeAttached();
      // The listing's cover draws, at the mockup's 356 by 206 inside the card's border.
      const image = dogwood.locator("img").first();
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      const box = await dogwood.locator('[data-slot="home-image"]').boundingBox();
      expect(Math.round(box?.width ?? 0)).toBe(356);
      expect(Math.round(box?.height ?? 0)).toBe(206);

      const brantley = card(page, "2210 Brantley Rd");
      await expect(brantley.getByText("Your turn to vote")).toBeVisible();
      await expect(brantley.getByText("No votes yet").locator("visible=true")).toBeVisible();
      const yes = brantley.getByRole("button", { name: "Yes", exact: true });
      await expect(yes).toHaveAttribute("aria-pressed", "false");
      expect((await yes.boundingBox())?.height).toBe(44);

      const mill = card(page, "907 Old Mill Ct");
      await expect(mill.getByText("Misses 1 of 7")).toBeVisible();
      await expect(mill.getByText("Lot is under 1 acre", { exact: true })).toBeVisible();
      await expect(mill.getByText("Ruled out: lot is under 1 acre")).toBeHidden();
      await expect(mill.getByText("No photo yet.", { exact: true })).toBeVisible();
      await expect(mill.locator("img")).toHaveCount(0);

      // Old UI is gone.
      for (const old of ["Expand homes", "Collapse homes", "Match", "Added by"]) {
        await expect(page.getByRole("main").getByText(old)).toHaveCount(0);
      }
      await expect(page.locator("main details")).toHaveCount(0);
      // No horizontal scroll at the design width or the floor.
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
    });

    test("desktop lays the cards out two across beside a 300px household rail", async ({ page }) => {
      await page.setViewportSize(desktop);
      await openList(page, rich);
      await expect(page.getByText("4 saved. 2 are waiting on your vote.")).toBeVisible();
      const boxes = await Promise.all((await cards(page).all()).map((item) => item.boundingBox()));
      const tops = boxes.map((itemBox) => Math.round(itemBox?.y ?? 0));
      expect(tops[0]).toBe(tops[1]);
      expect(tops[2]).toBe(tops[3]);
      expect(tops[2]).toBeGreaterThan(tops[0]);

      const rail = page.getByRole("complementary", { name: "Household" });
      expect(Math.round((await rail.boundingBox())?.width ?? 0)).toBe(300);
      for (const chipText of ["Up to $600k", "3+ beds", "2+ baths", "1,700+ sqft", "1+ acre", "2-car garage", "Single family"]) {
        await expect(rail.getByText(chipText, { exact: true })).toBeVisible();
      }
      await expect(rail.getByRole("link", { name: "Edit brief" })).toHaveAttribute("href", `/s/${rich.searchId}/criteria`);
      await expect(rail.getByRole("listitem").filter({ hasText: "Pat" })).toHaveText(/Pat\s*partner\s*1 to vote/);
      await expect(rail.getByRole("link", { name: "Invite someone" })).toHaveAttribute("href", `/s/${rich.searchId}/members`);

      // The desktop card asks with a pill, not buttons, and says why a ruled-out home is out.
      const brantley = card(page, "2210 Brantley Rd");
      await expect(brantley.getByText("Your turn", { exact: true })).toBeVisible();
      await expect(brantley.getByRole("button", { name: "Yes", exact: true })).toBeHidden();
      await expect(card(page, "907 Old Mill Ct").getByText("Ruled out: lot is under 1 acre")).toBeVisible();

      // search-management.md supersedes the hover-only desktop More button.
      const more = card(page, "118 Dogwood Hollow Rd").getByRole("button", { name: "More actions for 118 Dogwood Hollow Rd" });
      await expect(more).toHaveCSS("opacity", "1");
      await card(page, "118 Dogwood Hollow Rd").hover();
      await expect(more).toHaveCSS("opacity", "1");
    });

    test("the whole card opens the home, and its controls don't", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      const saddle = card(page, "42 Saddle Creek Ln");
      await saddle.getByRole("button", { name: "More actions for 42 Saddle Creek Ln" }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("Escape");
      expect(new URL(page.url()).pathname).toBe(`/s/${rich.searchId}`);
      // A tap on the picture, away from the link text, opens the home: the card's link covers it.
      const picture = await saddle.locator('[data-slot="home-image"]').boundingBox();
      if (!picture) throw new Error("no picture");
      await page.mouse.click(picture.x + 120, picture.y + 120);
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/homes/${rich.homes.saddle}`);
    });

    test("each chip shows its count and narrows the list, and the URL keeps it", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      const all = chip(page, /^All/);
      await expect(all).toHaveAttribute("aria-pressed", "true");
      for (const [name, count] of [["All", 4], ["Your turn", 2], ["Worth a look", 2], ["Check these", 1], ["Ruled out", 1]] as const) {
        await expect(chip(page, new RegExp(`^${name}`))).toHaveText(`${name}${count}`);
      }
      const expected: Array<[RegExp, string[], string]> = [
        [/^Your turn/, ["2210 Brantley Rd", "42 Saddle Creek Ln"], "turn"],
        [/^Worth a look/, ["118 Dogwood Hollow Rd", "2210 Brantley Rd"], "worth"],
        [/^Check these/, ["42 Saddle Creek Ln"], "check"],
        [/^Ruled out/, ["907 Old Mill Ct"], "ruled"],
      ];
      for (const [name, streets, view] of expected) {
        await chip(page, name).click();
        await expect(chip(page, name)).toHaveAttribute("aria-pressed", "true");
        await expect(all).toHaveAttribute("aria-pressed", "false");
        await expect.poll(() => cardStreets(page)).toEqual(streets);
        await expect(page.getByRole("status").filter({ hasText: /homes?$/ })).toHaveText(
          streets.length === 1 ? "1 home" : `${streets.length} homes`,
        );
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?view=${view}`);
      }
      await page.reload();
      await expect(chip(page, /^Ruled out/)).toHaveAttribute("aria-pressed", "true");
      // The chips scroll sideways on phone; the chosen one is scrolled into view.
      await expect(chip(page, /^Ruled out/)).toBeInViewport({ ratio: 1 });
      expect(await cardStreets(page)).toEqual(["907 Old Mill Ct"]);
      await all.click();
      await expect.poll(() => cardStreets(page)).toHaveLength(4);
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);

      // The search field narrows the list and the counts as you type.
      await page.getByRole("searchbox", { name: "Search homes" }).fill("Concord");
      await expect.poll(() => cardStreets(page)).toEqual(["907 Old Mill Ct"]);
      await expect(chip(page, /^All/)).toHaveText("All1");
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?q=Concord`);
    });

    test("sort reorders the cards and stays in the URL", async ({ page }) => {
      await page.setViewportSize(desktop);
      await openList(page, rich);
      const sort = page.getByRole("button", { name: "Sort, Best fit first" }).locator("visible=true");
      await sort.click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitemradio", { name: "Best fit first" })).toHaveAttribute("aria-checked", "true");
      await menu.getByRole("menuitemradio", { name: "Price low to high" }).click();
      await expect.poll(() => cardStreets(page)).toEqual(["2210 Brantley Rd", "907 Old Mill Ct", "42 Saddle Creek Ln", "118 Dogwood Hollow Rd"]);
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?sort=price-asc`);
      await page.getByRole("button", { name: "Sort, Price low to high" }).locator("visible=true").click();
      await page.getByRole("menu").getByRole("menuitemradio", { name: "Price high to low" }).click();
      await expect.poll(() => cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "42 Saddle Creek Ln", "907 Old Mill Ct", "2210 Brantley Rd"]);
      await page.reload();
      await expect.poll(() => cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "42 Saddle Creek Ln", "907 Old Mill Ct", "2210 Brantley Rd"]);

      // Phone: the sort is a text button on the result-count row.
      await page.setViewportSize(phone);
      await page.getByRole("button", { name: "Sort, Price high to low" }).locator("visible=true").click();
      await page.getByRole("menu").getByRole("menuitemradio", { name: "Newest" }).click();
      await expect.poll(() => cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "2210 Brantley Rd", "42 Saddle Creek Ln", "907 Old Mill Ct"]);
    });

    test("a bulk import's sentence shows on the list, then leaves the URL", async ({ page }) => {
      // Add home's bulk sheet lands here as ?list=<counts sentence> (importHomesAction).
      const sentence = "2 added. 1 already saved. 0 from the link. 0 skipped.";
      await page.setViewportSize(phone);
      await openList(page, rich, `?list=${encodeURIComponent(sentence)}&sort=price-asc`);
      const notice = page.getByRole("status").filter({ hasText: sentence });
      await expect(notice).toBeVisible();
      // The rest of the query stays, and so does what it shows.
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?sort=price-asc`);
      expect(await cardStreets(page)).toEqual(["2210 Brantley Rd", "907 Old Mill Ct", "42 Saddle Creek Ln", "118 Dogwood Hollow Rd"]);
      await expect(notice).toBeVisible();
      expect(await blocking(page)).toEqual([]);

      // Changing the list keeps the sentence in view and out of the URL.
      await chip(page, /^Your turn/).click();
      await expect(page).toHaveURL(/[?&]view=/);
      expect(page.url()).not.toContain("list=");
      await expect(notice).toBeVisible();

      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Homes" })).toBeVisible();
      await expect(page.getByText(sentence)).toHaveCount(0);
    });

    test("the Filters sheet counts as you choose, applies, and closes on Back", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      const filters = page.getByRole("button", { name: "Filters", exact: true });
      await filters.click();
      const sheet = page.getByRole("dialog", { name: "Filters" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Show 4 homes" })).toBeVisible();
      await sheet.getByRole("radiogroup", { name: "Beds" }).getByRole("radio", { name: "4+" }).click();
      await expect(sheet.getByRole("button", { name: "Show 2 homes" })).toBeVisible();
      await sheet.getByRole("button", { name: "Show 2 homes" }).click();
      await expect(sheet).toBeHidden();
      await expect.poll(() => cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "907 Old Mill Ct"]);
      const active = page.getByRole("button", { name: "Filters, 1 active" });
      await expect(active).toBeVisible();
      await expect(active).toBeFocused();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?minBeds=4`);

      // Back closes the sheet, drops the draft, and stays on the list.
      await active.click();
      await expect(sheet).toBeVisible();
      await sheet.getByRole("radiogroup", { name: "Your vote" }).getByRole("radio", { name: "Not voted" }).click();
      await expect(sheet.getByRole("button", { name: "Show 0 homes" })).toBeVisible();
      await page.goBack();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?minBeds=4`);
      expect(await cardStreets(page)).toEqual(["118 Dogwood Hollow Rd", "907 Old Mill Ct"]);

      // Status and group-by in the sheet, on desktop where it is a dialog.
      await page.setViewportSize(desktop);
      await page.getByRole("button", { name: "Filters, 1 active" }).click();
      await sheet.getByRole("button", { name: "Clear filters" }).click();
      await sheet.getByRole("combobox", { name: "Group by" }).click();
      await page.getByRole("option", { name: "Listing site" }).click();
      await sheet.getByRole("button", { name: "Show 4 homes" }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Zillow" })).toBeVisible();
      await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Realtor.com" })).toBeVisible();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}?group=site`);
    });

    test("a quick vote shows at once, saves, and Undo takes it back", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      const brantley = card(page, "2210 Brantley Rd");
      await brantley.getByRole("button", { name: "Yes", exact: true }).click();
      await expect(brantley.getByText("1 yes", { exact: true })).toBeVisible();
      // The buttons give way to the tally; focus stays on the card's link.
      await expect(brantley.getByRole("link", { name: "2210 Brantley Rd, China Grove, NC 28023" })).toBeFocused();
      await expect(brantley.getByText("Your turn to vote")).toBeHidden();
      await expect(brantley.getByRole("listitem").filter({ hasText: "Bea voted yes" })).toBeAttached();
      await expect(chip(page, /^Your turn/)).toHaveText("Your turn1");
      expect(new URL(page.url()).pathname).toBe(`/s/${rich.searchId}`);
      const voted = toast(page, "Voted yes");
      await expect(voted).toBeVisible();
      await expect
        .poll(async () => {
          const listed = await listHomes(rich.users.buyer, rich.searchId);
          return listed.ok ? listed.homes.find((home) => home.id === rich.homes.brantley)?.myVote : "error";
        })
        .toBe("yes");

      await voted.getByRole("button", { name: "Undo" }).click();
      await expect(brantley.getByText("Your turn to vote")).toBeVisible();
      await expect(brantley.getByText("No votes yet").locator("visible=true")).toBeVisible();
      await expect
        .poll(async () => {
          const listed = await listHomes(rich.users.buyer, rich.searchId);
          return listed.ok ? listed.homes.find((home) => home.id === rich.homes.brantley)?.myVote : "error";
        })
        .toBeNull();
      await page.reload();
      await expect(card(page, "2210 Brantley Rd").getByText("Your turn to vote")).toBeVisible();
    });

    test("a vote that fails rolls back and says so", async ({ page }) => {
      await page.setViewportSize(phone);
      await openList(page, rich);
      await page.route(`**/s/${rich.searchId}`, (route) =>
        route.request().method() === "POST" ? route.abort() : route.continue(),
      );
      const saddle = card(page, "42 Saddle Creek Ln");
      await saddle.getByRole("button", { name: "Maybe", exact: true }).click();
      await expect(toast(page, "Something went wrong. Try again.")).toBeVisible();
      await expect(saddle.getByText("Your turn to vote")).toBeVisible();
      await expect(saddle.getByText("1 yes, 1 maybe").locator("visible=true")).toBeVisible();
    });

    test("the More menu opens the home's actions and copies the address", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin });
      await page.setViewportSize(phone);
      await openList(page, rich);
      await card(page, "118 Dogwood Hollow Rd").getByRole("button", { name: "More actions for 118 Dogwood Hollow Rd" }).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText(["Open home", "Open in new tab", "View Plan for this home", "Open on Zillow", "Copy address", "Edit facts", "Select"]);
      await expect(menu.getByRole("menuitem", { name: "Open home" })).toHaveAttribute(
        "href",
        `/s/${rich.searchId}/homes/${rich.homes.dogwood}`,
      );
      const site = menu.getByRole("menuitem", { name: "Open on Zillow" });
      await expect(site).toHaveAttribute("target", "_blank");
      await expect(site).toHaveAttribute("href", /^https:\/\/(www\.)?zillow\.com\/homedetails\/118-Dogwood/);
      await settled(menu);
      expect(await blocking(page, '[role="menu"]')).toEqual([]);
      await menu.getByRole("menuitem", { name: "Copy address" }).click();
      await expect(toast(page, "Copied")).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("118 Dogwood Hollow Rd, Mooresville, NC 28115");

      // A home with an offer request sent stays, so its menu has no Remove.
      await card(page, "907 Old Mill Ct").getByRole("button", { name: "More actions for 907 Old Mill Ct" }).click();
      await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
        "Open home",
        "Open in new tab",
        "View Plan for this home",
        "Open on Realtor.com",
        "Copy address",
        "Edit facts",
        "Select",
        "Remove home",
      ]);
      await page.keyboard.press("Escape");
      await card(page, "118 Dogwood Hollow Rd").getByRole("button", { name: "More actions for 118 Dogwood Hollow Rd" }).click();
      await expect(page.getByRole("menu").getByRole("menuitem", { name: "Remove home" })).toHaveCount(0);
    });

    test("Remove home asks first, then removes the card", async ({ page }) => {
      await page.setViewportSize(desktop);
      await openList(page, rich);
      const mill = card(page, "907 Old Mill Ct");
      await mill.hover();
      await mill.getByRole("button", { name: "More actions for 907 Old Mill Ct" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Remove home" }).click();
      const confirm = page.getByRole("alertdialog", { name: "Remove 907 Old Mill Ct?" });
      await expect(confirm).toBeVisible();
      await expect(confirm).toContainText("Votes, notes, and comments on it are deleted.");
      await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
      await settled(confirm);
      expect(await blocking(page, '[role="alertdialog"]')).toEqual([]);
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toBeHidden();
      await expect(mill).toBeVisible();

      await mill.hover();
      await mill.getByRole("button", { name: "More actions for 907 Old Mill Ct" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Remove home" }).click();
      await confirm.getByRole("button", { name: "Remove home" }).click();
      await expect(mill).toHaveCount(0);
      await expect(toast(page, "Removed 907 Old Mill Ct")).toBeVisible();
      await expect(page.getByText("3 saved. 2 are waiting on your vote.")).toBeVisible();
      const listed = await listHomes(rich.users.buyer, rich.searchId);
      expect(listed.ok && listed.homes.some((home) => home.id === rich.homes.mill)).toBe(false);
    });

    test("the realtor gets the list without the buyer's tools", async ({ page, context }) => {
      await signInAs(context, rich.cookies.realtor);
      await page.setViewportSize(desktop);
      await openList(page, rich);
      await expect(page.getByText("4 saved. 2 are waiting on your vote.")).toBeVisible();
      const rail = page.getByRole("complementary", { name: "Household" });
      await expect(rail.getByRole("link", { name: "See brief" })).toBeVisible();
      await expect(rail.getByRole("link", { name: "Invite someone" })).toHaveCount(0);
      await expect(card(page, "907 Old Mill Ct").getByText("No photo yet.", { exact: true })).toBeVisible();
      const saddle = card(page, "42 Saddle Creek Ln");
      await saddle.hover();
      await saddle.getByRole("button", { name: "More actions for 42 Saddle Creek Ln" }).click();
      await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Open home", "Open in new tab", "View Plan for this home", "Open on Redfin", "Copy address"]);
      await page.keyboard.press("Escape");

      // On phone the realtor votes from the card too.
      await page.setViewportSize(phone);
      await expect(card(page, "907 Old Mill Ct").getByRole("group", { name: "Vote on 907 Old Mill Ct" })).toBeVisible();
    });

    for (const [label, viewport] of [
      ["phone", phone],
      ["desktop", desktop],
    ] as const) {
      test(`the list has no serious or critical axe violations on ${label}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await openList(page, rich);
        await expect.poll(() => cardStreets(page)).toHaveLength(4);
        expect(await blocking(page)).toEqual([]);

        await page.getByRole("button", { name: "Filters", exact: true }).click();
        const sheet = page.getByRole("dialog", { name: "Filters" });
        await expect(sheet).toBeVisible();
        await settled(sheet);
        expect(await blocking(page, '[role="dialog"]')).toEqual([]);
      });
    }
  });

  // docs/specs/decision-room.md: the brief on screen scores every home, the starter until Save brief.
  test("without a saved brief the starter brief scores the list, as it does the home page", async ({ page, context }) => {
    rich = await seedNoBriefList();
    await signInAs(context, rich.cookies.buyer);
    await page.setViewportSize(phone);
    await openList(page, rich, "?view=ruled");
    await expect(page.getByRole("group", { name: "Show" }).getByRole("button")).toHaveText([
      "All4",
      "Your turn2",
      "Worth a look2",
      "Check these1",
      "Ruled out1",
    ]);
    await expect(chip(page, /^Ruled out/)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => cardStreets(page)).toEqual(["907 Old Mill Ct"]);
    await expect(card(page, "907 Old Mill Ct").getByText("Misses 1 of 7")).toBeVisible();
    // Set your brief stays open until the buyer saves one.
    await expect(page.getByRole("main").getByRole("region", { name: "Get started" })).toBeVisible();

    await page.setViewportSize(desktop);
    const rail = page.getByRole("complementary", { name: "Household" });
    await expect(rail.getByText("Starter brief. Review and save it to make it yours.")).toBeVisible();
    await expect(rail.getByRole("link", { name: "Review brief" })).toHaveAttribute("href", `/s/${rich.searchId}/criteria`);
  });

  test.describe("with no homes", () => {
    test.beforeEach(async () => {
      rich = await seedEmptyList();
    });

    test("the buyer gets Get started and the empty list, and can hide Get started", async ({ page, context }) => {
      await signInAs(context, rich.cookies.buyer);
      await page.setViewportSize(phone);
      await openList(page, rich);
      const main = page.getByRole("main");
      await expect(main.getByText("0 saved", { exact: true })).toBeVisible();
      await expect(main.getByRole("heading", { name: "No homes yet" })).toBeVisible();
      await expect(main.getByText("Paste a link from Zillow, Redfin, or Realtor.com to add the first one.")).toBeVisible();
      await expect(main.getByRole("link", { name: "Add home", exact: true })).toHaveAttribute("href", `/s/${rich.searchId}/homes/new`);
      await expect(main.getByRole("searchbox")).toHaveCount(0);

      const getStarted = main.getByRole("region", { name: "Get started" });
      await expect(getStarted.getByRole("listitem")).toHaveCount(3);
      await expect(getStarted.getByRole("listitem").nth(1)).toContainText("(done)");
      expect(await blocking(page)).toEqual([]);
      await getStarted.getByRole("button", { name: "Hide Get started" }).click();
      await expect(getStarted).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1, name: "Homes" })).toBeFocused();
      await page.reload();
      await expect(main.getByRole("heading", { name: "No homes yet" })).toBeVisible();
      await expect(main.getByRole("region", { name: "Get started" })).toHaveCount(0);
    });

    // docs/specs/family-role.md: family can add a home, and their tab bar has Add home.
    test("family gets the same empty list and Add home as the household", async ({ page, context }) => {
      await signInAs(context, rich.cookies.family);
      for (const viewport of [phone, desktop]) {
        await page.setViewportSize(viewport);
        await openList(page, rich);
        const main = page.getByRole("main");
        await expect(main.getByRole("heading", { name: "No homes yet" })).toBeVisible();
        await expect(main.getByText("Paste a link from Zillow, Redfin, or Realtor.com to add the first one.")).toBeVisible();
        await expect(main.getByRole("link", { name: "Add home", exact: true })).toHaveAttribute(
          "href",
          `/s/${rich.searchId}/homes/new`,
        );
        await expect(main.getByRole("region", { name: "Get started" })).toHaveCount(0);
        expect(await blocking(page)).toEqual([]);
      }
    });
  });
});
