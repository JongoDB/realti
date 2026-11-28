import { eq } from "drizzle-orm";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes, listingSiteControls, memberships } from "../../lib/db/schema";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { seedPhotos } from "./seed-detail";
import { seedRichHousehold, type SessionCookie } from "./session";

// docs/specs/listing-feed.md § Pre-beta mitigations (RLT-82a-2): a site's display switch off hides
// its listing photos on the list and the home page; household uploads still show.
const viewports = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };

async function record(page: Page) {
  const requested: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if ((host === "127.0.0.1" || host === "localhost") && !url.includes("/api/photos/")) return route.continue();
    requested.push(url);
    const picture = housePicture(url);
    if (picture) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
    return route.abort();
  });
  return requested;
}
async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
const setZillowDisplay = (on: boolean) => getDb().update(listingSiteControls).set({ displayEnabled: on }).where(eq(listingSiteControls.siteKey, "zillow"));

test.describe("docs/specs/listing-feed.md", () => {
  test.afterEach(async () => { await setZillowDisplay(true); });

  for (const [size, viewport] of Object.entries(viewports)) {
    test(`Zillow display off: no Zillow photo is shown or requested; other sites and uploads still show (${size})`, async ({ page, context }, testInfo) => {
      const rich = await seedRichHousehold();
      await seedPhotos(rich.homes.dogwood, rich.users.partner, 2);
      await setZillowDisplay(false);
      const requested = await record(page);
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);

      await page.goto(`/s/${rich.searchId}`);
      await page.waitForLoadState("networkidle");
      await expect(page.locator('img[src*="zillowstatic.com"]')).toHaveCount(0);
      // Redfin and Realtor.com homes keep their listing photos.
      await expect(page.locator('img[src*="cdn-redfin.com"], img[src*="rdcpix.com"]').first()).toBeAttached();
      await page.screenshot({ path: testInfo.outputPath(`display-off-list-${size}.png`) });

      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { level: 1, name: "118 Dogwood Hollow Rd" })).toBeVisible();
      await expect(page.locator('img[src*="zillowstatic.com"]')).toHaveCount(0);
      // The household's own uploads are never masked.
      await expect(page.locator('img[src*="/api/photos/"]').first()).toBeAttached();
      await page.screenshot({ path: testInfo.outputPath(`display-off-home-${size}.png`) });

      expect(requested.filter(url => new URL(url).hostname.endsWith("zillowstatic.com"))).toEqual([]);
    });
  }

  test("Zillow display off: a listing-origin price is not shown; the household's own facts are (phone)", async ({ page, context }, testInfo) => {
    const rich = await seedRichHousehold();
    await getDb().update(homes).set({ fieldProvenance: { price_cents: "listing", beds: "user" } }).where(eq(homes.id, rich.homes.dogwood));
    await setZillowDisplay(false);
    await record(page);
    await page.setViewportSize(viewports.phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { level: 1, name: "118 Dogwood Hollow Rd" })).toBeVisible();
    await expect(page.getByText("$515,000")).toHaveCount(0);
    await expect(page.getByText("beds").first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("display-off-price-phone.png") });
  });

  for (const [size, viewport] of Object.entries(viewports)) {
    test(`a hidden listing price reads "Not on file · Ask your agent"; an empty one still reads "Price not entered" (${size})`, async ({ page, context }, testInfo) => {
      const rich = await seedRichHousehold();
      await getDb().update(homes).set({ fieldProvenance: { price_cents: "listing" } }).where(eq(homes.id, rich.homes.dogwood));
      await getDb().update(homes).set({ priceCents: null }).where(eq(homes.id, rich.homes.brantley));
      await setZillowDisplay(false);
      await record(page);
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      await page.waitForLoadState("networkidle");
      await expect(page.locator('[data-slot="price-text"]').filter({ visible: true }).first()).toHaveText("Not on file · . Ask your agent");
      await page.screenshot({ path: testInfo.outputPath(`price-not-on-file-home-${size}.png`) });
      await page.goto(`/s/${rich.searchId}`);
      await page.waitForLoadState("networkidle");
      const card = (street: string) => page.getByRole("article", { name: street }).locator('[data-slot="price-text"]');
      await expect(card("118 Dogwood Hollow Rd")).toHaveText("Not on file · . Ask your agent");
      await expect(card("2210 Brantley Rd")).toHaveText("Price not entered");
      await page.screenshot({ path: testInfo.outputPath(`price-not-on-file-list-${size}.png`) });
    });
  }

  // Darlene, #115: only "Ask your agent" links, to People, and only when there's a buyer's agent; it's
  // read as "Not on file. Ask your agent"; and "agent" never wraps alone beside the fit meter.
  const narrow = { "320": { width: 320, height: 700 }, "390": { width: 390, height: 844 }, "1280": { width: 1280, height: 800 } };
  for (const [size, viewport] of Object.entries(narrow)) {
    test(`a hidden price links "Ask your agent" to People only with a buyer's agent, and keeps it on one line (${size})`, async ({ page, context }, testInfo) => {
      const rich = await seedRichHousehold();
      await getDb().update(homes).set({ fieldProvenance: { price_cents: "listing" } }).where(eq(homes.id, rich.homes.dogwood));
      await setZillowDisplay(false);
      await record(page);
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);

      await page.goto(`/s/${rich.searchId}`);
      await page.waitForLoadState("networkidle");
      const price = page.getByRole("article", { name: "118 Dogwood Hollow Rd" }).locator('[data-slot="price-text"]');
      // Screen readers skip the middle dot and hear a full stop.
      await expect(price).toMatchAriaSnapshot(`
        - text: Not on file .
        - link "Ask your agent"
      `);
      const link = price.getByRole("link", { name: "Ask your agent", exact: true });
      await expect(link).toHaveAttribute("href", `/s/${rich.searchId}/members`);
      expect(await link.evaluate((element) => element.getClientRects().length)).toBe(1);
      await price.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`ask-your-agent-list-${size}.png`) });
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/s/${rich.searchId}/members$`));

      // With no buyer's agent on the search, the words are plain.
      await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.role, "realtor"));
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      await page.waitForLoadState("networkidle");
      const headline = page.locator('[data-slot="price-text"]').filter({ visible: true }).first();
      await expect(headline).toContainText("Ask your agent");
      await expect(headline.getByRole("link")).toHaveCount(0);
      expect(await headline.locator(".whitespace-nowrap").evaluate((element) => element.getClientRects().length)).toBe(1);
      await page.screenshot({ path: testInfo.outputPath(`ask-your-agent-plain-home-${size}.png`) });
    });
  }
});
