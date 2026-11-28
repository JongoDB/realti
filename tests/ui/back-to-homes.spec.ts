import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { detailCopy } from "../../lib/copy/detail";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { seedRichHousehold, type SessionCookie } from "./session";

// docs/specs/home-list.md § Back to the list (RLT-192): Kaja's report that Back jumped to the top.
const phone = { width: 390, height: 844 };
type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

async function images(page: Page) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if ((host === "127.0.0.1" || host === "localhost") && !url.includes("/api/photos/")) return route.continue();
    const picture = housePicture(url);
    if (picture) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
    return route.abort();
  });
}
async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
// Scroll the sorted list partway and open a card that is already on screen, so the click itself
// does not scroll. Returns where the list was.
async function openHomeFromScrolledList(page: Page, searchId: string) {
  await page.goto(`/s/${searchId}?sort=price`);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForFunction(() => Math.abs(window.scrollY - 700) < 2);
  const links = page.locator('a[data-slot="card-link"]').filter({ visible: true });
  let target = null;
  for (const link of await links.all()) {
    const box = await link.boundingBox();
    if (box && box.y > 80 && box.y + box.height < phone.height - 160) { target = link; break; }
  }
  if (!target) throw new Error("no card link on screen");
  const before = await page.evaluate(() => window.scrollY);
  await target.click();
  await page.locator(`a[aria-label="${detailCopy.backToHomes}"]`).first().waitFor();
  return before;
}

test.describe("docs/specs/home-list.md", () => {
  let rich: Rich;
  test.beforeEach(async ({ page, context }) => {
    rich = await seedRichHousehold();
    await images(page);
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
  });

  test("Back to homes returns to the same place in the list", async ({ page }) => {
    const before = await openHomeFromScrolledList(page, rich.searchId);
    await page.getByRole("link", { name: detailCopy.backToHomes }).click();
    await page.waitForURL((url) => !url.pathname.includes("/homes/"));
    expect(new URL(page.url()).search).toBe("?sort=price");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 40);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(40);
  });

  test("still returns to the place after the photo viewer was opened and closed", async ({ page }) => {
    const before = await openHomeFromScrolledList(page, rich.searchId);
    await page.getByRole("button", { name: /^Open photo 1 of / }).filter({ visible: true }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: detailCopy.backToHomes }).click();
    await page.waitForURL((url) => !url.pathname.includes("/homes/"));
    expect(new URL(page.url()).search).toBe("?sort=price");
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(40);
  });

  test("a home opened directly goes to its search's list and stays in the app", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    const back = page.getByRole("link", { name: detailCopy.backToHomes });
    await expect(back).toHaveAttribute("href", `/s/${rich.searchId}`);
    await back.click();
    await page.waitForURL(`${appOrigin}/s/${rich.searchId}`);
    expect(new URL(page.url()).origin).toBe(appOrigin);
  });

  for (const how of ["in the app", "by typed URL"] as const) test(`after leaving the home for another page ${how}, the arrow links to the list instead of going back there`, async ({ page }) => {
    await openHomeFromScrolledList(page, rich.searchId);
    const homeUrl = page.url();
    if (how === "in the app") {
      // The phone home page has no tab bar; move inside the app the way its links do.
      await page.evaluate((url) => (window as unknown as { next: { router: { push(url: string): void } } }).next.router.push(url), `/s/${rich.searchId}/plan`);
      await page.waitForURL(/\/plan/);
      await page.goBack();
      await page.waitForURL(homeUrl);
    } else {
      await page.goto(`/s/${rich.searchId}/plan`);
      await page.goto(homeUrl);
    }
    const back = page.getByRole("link", { name: detailCopy.backToHomes });
    await expect(back).toHaveAttribute("href", `/s/${rich.searchId}?sort=price`);
    await back.click();
    await page.waitForURL((url) => !url.pathname.includes("/homes/") && !url.pathname.includes("/plan"));
    expect(new URL(page.url()).pathname).toBe(`/s/${rich.searchId}`);
    expect(new URL(page.url()).search).toBe("?sort=price");
  });

  test("browser Back keeps working as before", async ({ page }) => {
    const before = await openHomeFromScrolledList(page, rich.searchId);
    await page.goBack();
    await page.waitForURL((url) => !url.pathname.includes("/homes/"));
    expect(new URL(page.url()).search).toBe("?sort=price");
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(40);
  });
});
