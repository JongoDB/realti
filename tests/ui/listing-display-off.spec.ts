import { eq } from "drizzle-orm";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { listingSiteControls } from "../../lib/db/schema";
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

    // Darlene, #112: hidden photos aren't "No photo yet." Brantley has Zillow photos and no uploads;
    // Old Mill (Realtor.com) truly has none.
    test(`Zillow display off: a home whose photos are hidden says so; one with none still says No photo yet (${size})`, async ({ page, context }, testInfo) => {
      const rich = await seedRichHousehold();
      await setZillowDisplay(false);
      await record(page);
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);

      await page.goto(`/s/${rich.searchId}`);
      await page.waitForLoadState("networkidle");
      const brantley = page.getByRole("article").filter({ hasText: "2210 Brantley Rd" });
      await expect(brantley.getByText("Realti isn't showing Zillow photos right now.", { exact: true })).toBeVisible();
      await expect(brantley.getByText("No photo yet.")).toHaveCount(0);
      const mill = page.getByRole("article").filter({ hasText: "907 Old Mill Ct" });
      await expect(mill.getByText("No photo yet.", { exact: true })).toBeVisible();
      await brantley.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`photos-hidden-list-${size}.png`) });

      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.brantley}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByText("Realti isn't showing Zillow photos right now. Add a photo you took.", { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(page.getByText(/No photos? yet/).filter({ visible: true })).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`photos-hidden-home-${size}.png`) });

      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.mill}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByText("No photo yet. Add a photo you took.", { exact: true }).filter({ visible: true })).toBeVisible();
    });
  }
});
