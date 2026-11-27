import { readFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { appOrigin } from "./env.mjs";
import { homeById, homesIn, seedListedHome } from "./seed-add";
import { seedHousehold, type SessionCookie } from "./session";

// Add home and Edit facts (docs/specs/ui-overhaul.md § Add home; docs/mockups/AddHome.dc.html).
// The dev server runs with E2E=1, so the listing read gets the pages in
// app/s/[searchId]/homes/e2e-listing-fetch.ts and never reaches Zillow, Redfin, or Realtor.com.

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

type Household = Awaited<ReturnType<typeof seedHousehold>>;

const validationMessage = "Check the highlighted fields and try again.";
const staleImage = "https://photos.zillowstatic.com/fp/realti-e2e-old-cc_ft_960.jpg";

// The mockup's house drawings as JPEGs, standing in for the listing images.
const pictures = new Map<string, Promise<Buffer>>();
function picture(name: string) {
  let made = pictures.get(name);
  if (!made) {
    made = readFile(path.join("docs/mockups/assets", `house-${name}.svg`)).then((svg) =>
      sharp(svg).resize(960, 600).jpeg().toBuffer(),
    );
    pictures.set(name, made);
  }
  return made;
}

// Serves the listing images locally and aborts (and records) anything else off the app's host. The
// read's whole gallery is served, since the home page loads the photo after the cover too
// (docs/specs/listing-gallery.md § Show).
async function guardNetwork(page: Page) {
  const outbound: string[] = [];
  const readPhotos: readonly string[] = e2eListings.readPhotos;
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    if (url === e2eListings.readImage || readPhotos.includes(url)) {
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture("ranch") });
    }
    if (url === e2eListings.secondImage) {
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture("craftsman") });
    }
    // The older image a seeded home starts with, before Read this listing again.
    if (url === staleImage) {
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture("colonial") });
    }
    outbound.push(url);
    return route.abort();
  });
  return outbound;
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

async function blockingViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

// Waits out enter animations, so axe reads settled colors.
async function settled(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

// The Paste button renders only once the page has hydrated (it asks the browser for the
// clipboard), so waiting for it keeps a fill from landing before React does.
async function openAddHome(page: Page, searchId: string) {
  await page.goto(`/s/${searchId}/homes/new`);
  await expect(page.getByRole("button", { name: "Paste", exact: true })).toBeVisible();
}

async function openEditFacts(page: Page, searchId: string, homeId: string) {
  await page.goto(`/s/${searchId}/homes/${homeId}/edit`);
  await page.waitForLoadState("networkidle");
}

function linkField(page: Page) {
  return page.getByLabel("Listing link");
}

function facts(page: Page) {
  return page.getByRole("region", { name: "Check the facts" });
}

function row(page: Page, label: string) {
  return facts(page).getByRole("button", { name: new RegExp(`^${label}\\b`) });
}

function addButton(page: Page) {
  return page.getByRole("button", { name: "Add home", exact: true });
}

async function expectTabBar(page: Page, shown: boolean) {
  // The phone frame's header and tab bar each carry the sections nav; the desktop nav has its own.
  const navs = page.getByRole("navigation", { name: "Search sections" });
  const viewport = page.viewportSize();
  const expected = viewport && viewport.width >= 1024 ? 1 : shown ? 1 : 0;
  await expect(navs).toHaveCount(expected);
}

async function readListingInto(page: Page, url: string) {
  await linkField(page).fill(url);
  await expect(page.getByText(/^Reading (Zillow|Redfin|Realtor\.com)…$/)).toBeVisible();
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let household: Household;
  let outbound: string[];

  test.beforeEach(async ({ page, context }) => {
    outbound = await guardNetwork(page);
    household = await seedHousehold();
    await signInAs(context, household.cookies.buyer);
  });

  test.afterEach(() => {
    expect(outbound).toEqual([]);
  });

  for (const [label, viewport] of viewports) {
    test(`pasting a link shows the skeleton, then the preview and the facts on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openAddHome(page, household.searchId);

      await expect(page.getByRole("heading", { level: 1, name: "Add home" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Close" })).toHaveAttribute("href", `/s/${household.searchId}`);
      await expectTabBar(page, false);
      await expect(page.getByText("Zillow, Redfin, Realtor.com, or any listing page.")).toBeVisible();
      await expect(facts(page)).toHaveCount(0);
      await expect(page.getByText("Pat, Rae, and Gran will see it on the list.")).toBeVisible();

      const box = await linkField(page).locator("xpath=..").boundingBox();
      expect(box?.height).toBe(52);

      await page.evaluate((url) => navigator.clipboard.writeText(url), e2eListings.read);
      await page.getByRole("button", { name: "Paste", exact: true }).click();
      await expect(linkField(page)).toHaveValue(e2eListings.read);
      await expect(page.getByText("Reading Zillow…")).toBeVisible();

      await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
      await expect(page.getByText("Reading Zillow…")).toHaveCount(0);
      const preview = page.getByRole("article");
      await expect(preview).toContainText("$439,900");
      await expect(preview).toContainText("3 bd");
      await expect(preview).toContainText("1,860 sqft");
      await expect(preview).toContainText("2210 Brantley Rd, China Grove, NC 28023");
      await expect(preview.locator("img")).toHaveAttribute("src", e2eListings.readImage);

      await expect(row(page, "Price")).toContainText("$439,900");
      await expect(row(page, "Price")).toContainText("from Zillow");
      await expect(row(page, "Lot")).toContainText("1.2 acres");
      await expect(row(page, "Home type")).toContainText("Single family");
      await expect(row(page, "Status")).toContainText("For sale");
      await expect(row(page, "HOA")).toContainText("Add");
      await expect(row(page, "HOA")).not.toContainText("from Zillow");
      await expect(page.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
    });
  }

  for (const [label, viewport] of [["phone", phone], ["320px-phone", { width: 320, height: 740 }], ["desktop", desktop]] as const) {
    const name = "an address typed by hand still needs a listing link before Add home";
    test(label === "phone" ? name : `${name} on ${label}`, async ({ page }) => {
      const clientErrors: string[] = [];
      page.on("pageerror", error => clientErrors.push(error.message));
      page.on("console", message => { if (message.type() === "error") clientErrors.push(message.text()); });
      await page.setViewportSize(viewport);
      await openAddHome(page, household.searchId);
      const needs = page.locator("#add-home-needs");
      const before = await homesIn(household.searchId);
      const submissions: string[] = [];
      page.on("request", request => {
        if (request.method() === "POST" && request.headers()["next-action"]) submissions.push(request.url());
      });
      await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");
      await expect(needs).toBeVisible();
      await page.getByRole("button", { name: "Enter facts by hand" }).click();
      await row(page, "Address").click();
      await page.getByLabel("Street address", { exact: true }).fill("12 Elm St");
      await page.getByRole("button", { name: "Done" }).click();
      await expect(row(page, "Address")).toContainText("12 Elm St");
      await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");
      await expect(needs).toHaveText("Add a listing link, even when entering facts by hand.");
      await expect(addButton(page)).toHaveAttribute("aria-describedby", "add-home-needs");
      await linkField(page).fill("   ");
      await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");
      // aria-disabled stays focusable; neither click nor Enter dispatches a save.
      await addButton(page).click({ force: true });
      await addButton(page).focus();
      await page.keyboard.press("Enter");
      await expect(addButton(page)).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/new$`));
      await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveCount(0);
      expect(submissions).toEqual([]);
      expect(await homesIn(household.searchId)).toEqual(before);
      await settled(page);
      expect(await blockingViolations(page)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`manual-link-required-${label}.png`), fullPage: true });
      // A safe HTTPS link Realti cannot read still allows the manually typed facts.
      await linkField(page).fill(`https://example.com/listing/manual-${label}`);
      await expect(addButton(page)).not.toHaveAttribute("aria-disabled", "true");
      await expect(needs).toHaveCount(0);
      await expect(row(page, "Address")).toContainText("12 Elm St");
      // Clearing that link must make the action unavailable even with an address.
      await linkField(page).fill("");
      await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");
      await expect(needs).toBeVisible();
      await linkField(page).fill(`https://example.com/listing/manual-${label}`);
      await addButton(page).click();
      await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]+$`));
      const saved = (await homesIn(household.searchId)).find(home => home.sourceUrl === `https://example.com/listing/manual-${label}`);
      expect(saved).toMatchObject({ addressLine: "12 Elm St" });
      expect(clientErrors).toEqual([]);
    });
  }

  test("editing fact rows keeps what was typed, drops the site tag, and saves it", async ({ page }) => {
    await page.setViewportSize(phone);
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.read);
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();

    await row(page, "HOA").click();
    const hoa = page.getByLabel("HOA", { exact: true });
    await expect(hoa).toBeFocused();
    await hoa.fill("120");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(row(page, "HOA")).toContainText("$120 a month");
    await expect(row(page, "HOA")).toBeFocused();

    await row(page, "Price").click();
    await page.getByLabel("Price", { exact: true }).fill("435,000");
    await page.getByLabel("Price", { exact: true }).press("Enter");
    await expect(row(page, "Price")).toContainText("$435,000");
    await expect(row(page, "Price")).not.toContainText("from Zillow");
    // Enter in a fact closes the editor; it does not add the home.
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/new$`));

    await row(page, "Garage").click();
    await page.getByRole("group", { name: "Garage" }).getByRole("button", { name: "Yes" }).click();
    await expect(row(page, "Garage")).toContainText("Yes");

    await addButton(page).click();
    // The toast is emitted before navigation; cold route compilation can outlast its lifetime.
    await expect(page.getByText("Home added")).toBeVisible();
    // The destination's RSC response can remain pending after the save and toast succeed.
    await page.waitForURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    const homeId = new URL(page.url()).pathname.split("/").pop() ?? "";
    const saved = await homeById(homeId);
    expect(saved).toMatchObject({
      priceCents: 43_500_000,
      hoaMonthlyCents: 12_000,
      garage: true,
      beds: 3,
      lotSqft: 52_272,
      imageUrl: e2eListings.readImage,
    });
  });

  for (const [label, viewport] of viewports) {
    test(`a validation error keeps every value and points at the field on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openAddHome(page, household.searchId);
      await page.getByRole("button", { name: "Enter facts by hand" }).click();
      await expect(facts(page)).toBeVisible();
      await linkField(page).fill("https://example.com/listing/validation");
      await expect(page.getByText("Saved as a link. Add the facts you want to compare.")).toBeVisible();

      await row(page, "Beds").click();
      await page.getByLabel("Beds", { exact: true }).fill("4");
      await page.getByRole("button", { name: "Done" }).click();
      await row(page, "Price").click();
      await page.getByLabel("Price", { exact: true }).fill("10.999");
      await page.getByRole("button", { name: "Done" }).click();

      await addButton(page).click();
      const price = page.getByLabel("Price", { exact: true });
      await expect(price).toBeFocused();
      await expect(price).toHaveValue("10.999");
      await expect(price).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText(validationMessage)).toBeVisible();
      await expect(row(page, "Beds")).toContainText("4");
      await expect(linkField(page)).toHaveValue("https://example.com/listing/validation");
      expect((await homesIn(household.searchId)).map((home) => home.sourceUrl)).toEqual([
        "https://example.com/listing/lake-norman",
      ]);

      await price.fill("439,900");
      await page.getByRole("button", { name: "Done" }).click();
      await addButton(page).click();
      await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    });
  }

  test("a duplicate shows the inline alert with a link to the saved home", async ({ page }) => {
    await page.setViewportSize(phone);
    await openAddHome(page, household.searchId);
    await linkField(page).fill("https://example.com/listing/lake-norman");
    await expect(page.getByText("Saved as a link. Add the facts you want to compare.")).toBeVisible();
    await row(page, "Beds").click();
    await page.getByLabel("Beds", { exact: true }).fill("5");
    await page.getByRole("button", { name: "Done" }).click();
    await addButton(page).click();

    // Next's route announcer is an empty alert too.
    const alert = page.getByRole("alert").filter({ hasText: "This home is already saved." });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("link", { name: "Open it" })).toHaveAttribute(
      "href",
      `/s/${household.searchId}/homes/${household.homeId}`,
    );
    await expect(row(page, "Beds")).toContainText("5");
    expect(await homesIn(household.searchId)).toHaveLength(1);
    expect((await homeById(household.homeId))?.beds).toBeNull();
  });

  test("a refused read and a page for a different home fill only the address, from the link", async ({ page }) => {
    await page.setViewportSize(phone);
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.blocked);
    await expect(page.getByText("The listing site did not return the page. The address is from the link.")).toBeVisible();
    await expect(row(page, "Address")).toContainText("220 Ketner Farm Rd, China Grove, NC 28023");
    await expect(row(page, "Address")).not.toContainText("from Zillow");
    await expect(row(page, "Price")).toContainText("Add");
    await expect(page.getByRole("article")).toContainText("Price not entered");

    // The page answers for 15 Other St, so none of its facts are used.
    await readListingInto(page, e2eListings.different);
    await expect(
      page.getByText("The listing site did not return the page. The address is from the link."),
    ).toBeVisible();
    await expect(row(page, "Address")).toContainText("907 Old Mill Ct, Concord, NC 28025");
    await expect(row(page, "Price")).toContainText("Add");
    await expect(page.getByRole("article")).not.toContainText("$250,000");

    // A link that isn't https says so in words, not a code.
    await linkField(page).fill("http://www.zillow.com/homedetails/1_zpid/");
    await expect(page.getByText("Use the full link, starting with https://.")).toBeVisible();
  });

  for (const [label, viewport] of viewports) {
    test(`the bulk sheet opens, closes with Back, keeps its text on an error, and adds homes on ${label}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await openAddHome(page, household.searchId);
      await linkField(page).fill("https://example.com/listing/kept");

      const trigger = page.getByRole("button", { name: "Paste a list of links" });
      await trigger.click();
      const sheet = page.getByRole("dialog", { name: "Add several homes" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByLabel("Paste listing links")).toBeVisible();

      await page.goBack();
      await expect(sheet).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/new$`));
      await expect(linkField(page)).toHaveValue("https://example.com/listing/kept");
      await expect(trigger).toBeFocused();

      await trigger.click();
      const links = sheet.getByLabel("Paste listing links");
      await links.fill("not a link");
      await sheet.getByRole("button", { name: "Add these homes" }).click();
      await expect(sheet.getByText(validationMessage)).toBeVisible();
      await expect(links).toHaveValue("not a link");

      await links.fill("https://example.com/listing/one\nhttps://example.com/listing/two");
      await sheet.getByRole("button", { name: "Add these homes" }).click();
      // Import redirects to the list. On a cold runner the sheet can still be pending when a
      // visibility assertion's budget expires, so wait for navigation before checking its UI.
      await page.waitForURL((url) => url.pathname === `/s/${household.searchId}`);
      // The list shows the counts sentence it was sent as ?list=, then drops it from the URL.
      await expect(page.getByRole("status").filter({ hasText: /^2 added\. 0 already saved\./ })).toBeVisible();
      await expect(page).toHaveURL(`${appOrigin}/s/${household.searchId}`);
      await expect.poll(() => homesIn(household.searchId)).toHaveLength(3);
    });
  }

  test("changing the link after a read drops that read's image, so it is not saved", async ({ page }) => {
    await page.setViewportSize(phone);
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.read);
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();

    await linkField(page).fill("https://example.com/listing/plain-after-read");
    await expect(page.getByText("Saved as a link. Add the facts you want to compare.")).toBeVisible();
    await expect(row(page, "Price")).toContainText("Add");
    await addButton(page).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    const homeId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(await homeById(homeId)).toMatchObject({
      sourceUrl: "https://example.com/listing/plain-after-read",
      imageUrl: null,
      priceCents: null,
    });
  });

  test("a read that finishes after the link changed is ignored", async ({ page }) => {
    await page.setViewportSize(phone);
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.read);
    // The read is still running: switch to another listing before it answers.
    await linkField(page).fill(e2eListings.second);
    await expect(page.getByText("Read from Redfin. Check the facts below.")).toBeVisible();
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toHaveCount(0);
    await expect(page.getByRole("article")).toContainText("42 Saddle Creek Ln");
    await expect(page.getByRole("article").locator("img")).toHaveAttribute("src", e2eListings.secondImage);

    await addButton(page).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    const homeId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(await homeById(homeId)).toMatchObject({
      addressLine: "42 Saddle Creek Ln",
      priceCents: 48_900_000,
      imageUrl: e2eListings.secondImage,
    });
  });

  for (const [label, viewport] of viewports) {
    test(`Edit facts reads the listing again and saves on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const oldImage = staleImage;
      const homeId = await seedListedHome(household.searchId, e2eListings.read, oldImage);
      await openEditFacts(page, household.searchId, homeId);

      await expect(page.getByRole("heading", { level: 1, name: "Edit facts" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Close" })).toHaveAttribute(
        "href",
        `/s/${household.searchId}/homes/${homeId}`,
      );
      await expectTabBar(page, false);
      await expect(page.getByText("zillow.com/homedetails/2210-Brantley-Rd")).toBeVisible();
      await expect(row(page, "Price")).toContainText("$450,000");
      await expect(row(page, "Status")).toContainText("Pending");

      // A bad value keeps what was typed.
      await row(page, "Beds").click();
      await page.getByLabel("Beds", { exact: true }).fill("three");
      await page.getByRole("button", { name: "Done" }).click();
      await page.getByRole("button", { name: "Save home" }).click();
      await expect(page.getByLabel("Beds", { exact: true })).toHaveValue("three");
      await expect(page.getByText(validationMessage)).toBeVisible();
      await page.getByLabel("Beds", { exact: true }).fill("3");
      await page.getByRole("button", { name: "Done" }).click();

      await page.getByRole("button", { name: "Read this listing again" }).click();
      await expect(page.getByText("Reading Zillow…")).toBeVisible();
      await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
      await expect(row(page, "Price")).toContainText("$439,900");
      await expect(row(page, "Price")).toContainText("from Zillow");
      await expect(row(page, "Status")).toContainText("For sale");
      await expect(row(page, "Stories")).toContainText("1");

      await page.getByRole("button", { name: "Save home" }).click();
      await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/${homeId}$`));
      await expect(page.getByText("Home saved")).toBeVisible();
      expect(await homeById(homeId)).toMatchObject({
        priceCents: 43_990_000,
        status: "active",
        sqft: 1860,
        summary: "Ranch on a quiet road.",
        imageUrl: e2eListings.readImage,
      });
    });
  }

  test("Edit facts saved without a re-read keeps the stored image", async ({ page }) => {
    await page.setViewportSize(phone);
    const oldImage = staleImage;
    const homeId = await seedListedHome(household.searchId, e2eListings.read, oldImage);
    await openEditFacts(page, household.searchId, homeId);
    await row(page, "Beds").click();
    await page.getByLabel("Beds", { exact: true }).fill("4");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Save home" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/${homeId}$`));
    expect(await homeById(homeId)).toMatchObject({ beds: 4, imageUrl: oldImage });
  });

  for (const [label, viewport] of viewports) {
    test(`Add home and Edit facts have no serious or critical axe violations on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openAddHome(page, household.searchId);
      await expect(linkField(page)).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      await readListingInto(page, e2eListings.read);
      await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
      await row(page, "HOA").click();
      expect(await blockingViolations(page)).toEqual([]);
      await page.getByRole("button", { name: "Done" }).click();

      await page.getByRole("button", { name: "More facts" }).click();
      await expect(row(page, "Heat and cool")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      await page.getByRole("button", { name: "Paste a list of links" }).click();
      await expect(page.getByRole("dialog", { name: "Add several homes" })).toBeVisible();
      await settled(page);
      expect(await blockingViolations(page)).toEqual([]);
      await page.keyboard.press("Escape");

      const homeId = await seedListedHome(household.searchId, e2eListings.second, e2eListings.secondImage);
      await openEditFacts(page, household.searchId, homeId);
      await expect(page.getByRole("heading", { level: 1, name: "Edit facts" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
    });
  }
});

// The form carries the read's gallery to the server (docs/specs/listing-gallery.md § Store). Only the
// cover shows in PR 1, so the other photos are never requested (afterEach: no outbound requests).
test.describe("docs/specs/listing-gallery.md", () => {
  let household: Household;
  let outbound: string[];

  test.beforeEach(async ({ page, context }) => {
    outbound = await guardNetwork(page);
    household = await seedHousehold();
    await signInAs(context, household.cookies.buyer);
    await page.setViewportSize(phone);
  });

  test.afterEach(() => {
    expect(outbound).toEqual([]);
  });

  async function addedHomeId(page: Page) {
    await addButton(page).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    return new URL(page.url()).pathname.split("/").pop() ?? "";
  }

  test("Add home stores the read's gallery, with its first photo as the cover", async ({ page }) => {
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.read);
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
    const homeId = await addedHomeId(page);
    expect(await homeById(homeId)).toMatchObject({
      imageUrl: e2eListings.readImage,
      listingPhotoUrls: [...e2eListings.readPhotos],
    });
  });

  test("a refused read stores no gallery, so the home stays a Get listing photos candidate", async ({ page }) => {
    await openAddHome(page, household.searchId);
    await readListingInto(page, e2eListings.blocked);
    await expect(page.getByText("The listing site did not return the page. The address is from the link.")).toBeVisible();
    const homeId = await addedHomeId(page);
    expect(await homeById(homeId)).toMatchObject({ addressLine: "220 Ketner Farm Rd", imageUrl: null, listingPhotoUrls: null });
  });

  test("Edit facts replaces the gallery only when the listing is read again", async ({ page }) => {
    const homeId = await seedListedHome(household.searchId, e2eListings.read, staleImage);
    await openEditFacts(page, household.searchId, homeId);
    await row(page, "Beds").click();
    await page.getByLabel("Beds", { exact: true }).fill("4");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Save home" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/${homeId}$`));
    expect(await homeById(homeId)).toMatchObject({ beds: 4, imageUrl: staleImage, listingPhotoUrls: [staleImage] });

    await openEditFacts(page, household.searchId, homeId);
    await page.getByRole("button", { name: "Read this listing again" }).click();
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
    await page.getByRole("button", { name: "Save home" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/${homeId}$`));
    await expect(page.getByText("Home saved")).toBeVisible();
    expect(await homeById(homeId)).toMatchObject({
      imageUrl: e2eListings.readImage,
      listingPhotoUrls: [...e2eListings.readPhotos],
    });
  });

  test("Edit facts keeps the gallery when the listing site refuses the re-read", async ({ page }) => {
    const homeId = await seedListedHome(household.searchId, e2eListings.blocked, staleImage);
    await openEditFacts(page, household.searchId, homeId);
    await page.getByRole("button", { name: "Read this listing again" }).click();
    await expect(page.getByText("The listing site did not return the page. The address is from the link.")).toBeVisible();
    await page.getByRole("button", { name: "Save home" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${household.searchId}/homes/${homeId}$`));
    expect(await homeById(homeId)).toMatchObject({ imageUrl: staleImage, listingPhotoUrls: [staleImage] });
  });
});
