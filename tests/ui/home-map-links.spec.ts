import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { detailCopy } from "../../lib/copy/detail";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { seedRichHousehold, type SessionCookie } from "./session";

// docs/specs/property-map.md (RLT-190, A1): Satellite view and Traffic links on the home page.
const viewports = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

// Serves the mockup images and records any other request that leaves the app's host.
async function recordOutbound(page: Page) {
  const outbound: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if ((host === "127.0.0.1" || host === "localhost") && !url.includes("/api/photos/")) return route.continue();
    const picture = housePicture(url);
    if (picture) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
    outbound.push(url);
    return route.abort();
  });
  return outbound;
}
async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function setCurrentPoint(homeId: string) {
  const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
  await getDb().update(homes).set({
    geocodeLatitude: 39.9526, geocodeLongitude: -75.1636, jurisdictionAddressKey: addressKey(row),
    jurisdictionLookup: { ...newLookup(Date.now()), status: "resolved", resolvedAt: new Date().toISOString() },
  }).where(eq(homes.id, homeId));
}

test.describe("docs/specs/property-map.md", () => {
  let rich: Rich;
  test.beforeEach(async () => { rich = await seedRichHousehold(); });

  for (const [size, viewport] of Object.entries(viewports)) {
    test(`Satellite view and Traffic open Google Maps on the home's point, with nothing sent on load (${size})`, async ({ page, context }, testInfo) => {
      await setCurrentPoint(rich.homes.dogwood);
      const outbound = await recordOutbound(page);
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.family);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      await page.waitForLoadState("networkidle");

      const satellite = page.getByRole("link", { name: detailCopy.satelliteView });
      const traffic = page.getByRole("link", { name: detailCopy.trafficView });
      await expect(satellite).toBeVisible();
      await expect(traffic).toBeVisible();
      await expect(satellite).toHaveAttribute("href", "https://www.google.com/maps/@?api=1&map_action=map&center=39.952600%2C-75.163600&zoom=18&basemap=satellite");
      await expect(traffic).toHaveAttribute("href", "https://www.google.com/maps/@?api=1&map_action=map&center=39.952600%2C-75.163600&zoom=15&layer=traffic");
      for (const link of [satellite, traffic]) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
        await expect(link).toHaveAccessibleDescription(detailCopy.opensGoogleMaps);
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByText(detailCopy.mapNote).filter({ visible: true })).toHaveCount(1);
      await satellite.focus();
      await expect(satellite).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(traffic).toBeFocused();

      expect(outbound.filter((url) => new URL(url).hostname.endsWith("google.com"))).toEqual([]);
      await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
      const blocking = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
      expect(blocking).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`home-map-links-${size}.png`) });
    });
  }

  test("without a current point there is one View on Google Maps link to the address search", async ({ page, context }, testInfo) => {
    await recordOutbound(page);
    await page.setViewportSize(viewports.phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    const view = page.getByRole("link", { name: detailCopy.viewOnGoogleMaps });
    await expect(view).toBeVisible();
    await expect(view).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=118%20Dogwood%20Hollow%20Rd/);
    await expect(view).toHaveAttribute("target", "_blank");
    await expect(view).toHaveAccessibleDescription(detailCopy.opensGoogleMaps);
    await expect(page.getByRole("link", { name: detailCopy.satelliteView })).toHaveCount(0);
    await expect(page.getByRole("link", { name: detailCopy.trafficView })).toHaveCount(0);
    await expect(page.getByText(detailCopy.mapNote).filter({ visible: true })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath("home-map-links-search-phone.png") });
  });

  test("the note stays whole at 390 px: no one-word last line", async ({ page, context }) => {
    await setCurrentPoint(rich.homes.dogwood);
    await recordOutbound(page);
    await page.setViewportSize(viewports.phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    const note = page.getByText(detailCopy.mapNote).filter({ visible: true });
    await expect(note).toBeVisible();
    // A one-line note, or a last line longer than one word.
    const lastLine = await note.evaluate((element) => {
      const range = document.createRange(); range.selectNodeContents(element);
      const rects = [...range.getClientRects()]; const last = rects.at(-1)!;
      const words = (element.textContent ?? "").split(" ");
      let tail = ""; for (let i = words.length - 1; i >= 0; i--) { const r = document.createRange(); const text = element.firstChild!; const start = (element.textContent ?? "").lastIndexOf(words[i]); r.setStart(text, start); r.setEnd(text, start + words[i].length); if (Math.round(r.getBoundingClientRect().top) !== Math.round(last.top)) break; tail = words[i] + (tail ? " " + tail : ""); }
      return { lines: new Set(rects.map((rect) => Math.round(rect.top))).size, tail };
    });
    expect(lastLine.lines === 1 || lastLine.tail.includes(" "), JSON.stringify(lastLine)).toBe(true);
  });
});
