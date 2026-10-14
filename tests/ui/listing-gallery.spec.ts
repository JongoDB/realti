import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { seedMockupList, signInAs, type RichHousehold } from "./seed-list";

// Listing galleries on the homes list cards (docs/specs/listing-gallery.md § Homes list cards),
// against the rich seed: Dogwood has 6 listing photos and Brantley 13. The home page's hero, mosaic,
// and viewer are in listing-gallery-home.spec.ts.

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

// Serves the seeded photos locally (tests/ui/pictures.ts) and fails the ones a spec breaks, as a
// listing site's photo can. Anything else leaving the app's host is recorded and aborted.
async function serveImages(page: Page, broken: readonly string[] = []) {
  const outbound: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    const local = host === "127.0.0.1" || host === "localhost";
    if (local && !url.includes("/api/photos/")) return route.continue();
    if (broken.includes(url)) return route.fulfill({ status: 404, body: "" });
    const picture = housePicture(url);
    if (picture) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
    outbound.push(url);
    return route.abort();
  });
  return outbound;
}

async function blocking(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

function card(page: Page, street: string) {
  return page.getByRole("article", { name: street, exact: true });
}

function strip(container: Locator) {
  return container.locator('[data-slot="photo-strip"]');
}

// Which slide a strip shows, from its scroll position, once it has come to rest on one.
function slideOf(container: Locator) {
  return strip(container).evaluate((element) => {
    const at = element.scrollLeft / element.clientWidth;
    return Math.abs(at - Math.round(at)) < 0.01 ? Math.round(at) : at;
  });
}

// A finger drag across an element, from its middle, through Chrome's touch input.
async function drag(page: Page, target: Locator, dx: number, dy: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error("no box");
  const client = await page.context().newCDPSession(page);
  await client.send("Input.synthesizeScrollGesture", {
    x: Math.round(box.x + box.width / 2),
    y: Math.round(box.y + box.height / 2),
    xDistance: dx,
    yDistance: dy,
    gestureSourceType: "touch",
    speed: 900,
  });
  await client.detach();
}

async function openList(page: Page, rich: RichHousehold) {
  await page.goto(`/s/${rich.searchId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Homes" })).toBeVisible();
}

test.describe("docs/specs/listing-gallery.md", () => {
  let rich: RichHousehold;

  test.beforeEach(async ({ context }) => {
    rich = await seedMockupList();
    await signInAs(context, rich.cookies.buyer);
  });

  test.describe("on a phone", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: phone });

    test("a swipe changes a card's photo without opening the home, and a tap opens it", async ({ page }) => {
      const outbound = await serveImages(page);
      await openList(page, rich);
      const brantley = card(page, "2210 Brantley Rd");
      const photos = brantley.locator('[data-slot="home-image"]');
      await photos.scrollIntoViewIfNeeded();
      await expect(brantley.getByRole("img", { name: "2210 Brantley Rd, photo 1 of 13" })).toBeVisible();
      // Touch pointers get no previous and next buttons.
      await expect(brantley.getByRole("button", { name: "Next photo" })).toBeHidden();

      await drag(page, photos, -220, 0);
      await expect.poll(() => slideOf(photos)).toBe(1);
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);
      await expect(brantley.getByRole("img", { name: "2210 Brantley Rd, photo 2 of 13" })).toBeVisible();
      await expect(brantley.locator('[data-slot="photo-dots"] [data-current]')).toHaveCount(1);
      // The photo after the current one now has its src; the ones further on still wait.
      await expect(brantley.getByRole("img", { name: "2210 Brantley Rd, photo 3 of 13" })).toHaveAttribute("src", /realti-seed-brantley-3-/);
      await expect(brantley.getByRole("img", { name: "2210 Brantley Rd, photo 5 of 13" })).not.toHaveAttribute("src", /.+/);

      // A vertical drag scrolls the page and leaves the photo where it was.
      const top = await page.evaluate(() => window.scrollY);
      await drag(page, photos, 0, -240);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top + 100);
      expect(await slideOf(photos)).toBe(1);

      await photos.scrollIntoViewIfNeeded();
      const box = await photos.boundingBox();
      if (!box) throw new Error("no box");
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/homes/${rich.homes.brantley}`);
      expect(outbound).toEqual([]);
    });

    test("a card shows its first photo again after a re-sort", async ({ page }) => {
      await serveImages(page);
      await openList(page, rich);
      const dogwood = card(page, "118 Dogwood Hollow Rd");
      const photos = dogwood.locator('[data-slot="home-image"]');
      await drag(page, photos, -220, 0);
      await expect.poll(() => slideOf(photos)).toBe(1);
      await drag(page, photos, -220, 0);
      await expect.poll(() => slideOf(photos)).toBe(2);
      await page.getByRole("button", { name: /^Sort,/ }).filter({ visible: true }).click();
      await page.getByRole("menuitemradio", { name: "Newest" }).click();
      await expect.poll(() => slideOf(photos)).toBe(0);
    });
  });

  test.describe("on a desktop", () => {
    test.use({ viewport: desktop });

    test("card arrows step through the photos, hide at the ends, and never open the home", async ({ page }) => {
      const outbound = await serveImages(page);
      await openList(page, rich);
      const dogwood = card(page, "118 Dogwood Hollow Rd");
      const previous = dogwood.getByRole("button", { name: "Previous photo" });
      const next = dogwood.getByRole("button", { name: "Next photo" });
      await expect(previous).toBeHidden();
      await dogwood.locator('[data-slot="home-image"]').hover();
      await expect(next).toBeVisible();
      await expect(next).toHaveCSS("opacity", "1");
      expect(await next.boundingBox()).toMatchObject({ width: 32, height: 32 });

      for (let slide = 1; slide <= 5; slide += 1) {
        await next.click();
        await expect.poll(() => slideOf(dogwood)).toBe(slide);
      }
      await expect(next).toBeHidden();
      await expect(previous).toBeVisible();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);
      await previous.click();
      await expect.poll(() => slideOf(dogwood)).toBe(4);
      await expect(next).toBeVisible();

      // Brantley's 13th slide is the See all panel, which opens the home.
      const brantley = card(page, "2210 Brantley Rd");
      await brantley.locator('[data-slot="home-image"]').hover();
      for (let slide = 1; slide <= 12; slide += 1) await brantley.getByRole("button", { name: "Next photo" }).click();
      await expect.poll(() => slideOf(brantley)).toBe(12);
      await expect(brantley.getByRole("button", { name: "Next photo" })).toBeHidden();
      const seeAll = brantley.getByRole("link", { name: "See all 13 photos of 2210 Brantley Rd" });
      await expect(seeAll).toBeVisible();
      expect(await blocking(page)).toEqual([]);
      await seeAll.click();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/homes/${rich.homes.brantley}`);
      expect(outbound).toEqual([]);
    });

    test("a card's photos take one tab stop, step with the arrow keys, and show the buttons", async ({ page }) => {
      await serveImages(page);
      await openList(page, rich);
      const dogwood = card(page, "118 Dogwood Hollow Rd");
      const photos = dogwood.getByRole("group", { name: "Photos of 118 Dogwood Hollow Rd" });
      await photos.focus();
      await expect(dogwood.getByRole("button", { name: "Next photo" })).toHaveCSS("opacity", "1");
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => slideOf(dogwood)).toBe(1);
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => slideOf(dogwood)).toBe(2);
      await page.keyboard.press("ArrowLeft");
      await expect.poll(() => slideOf(dogwood)).toBe(1);
      await expect(dogwood.getByRole("button", { name: "Previous photo" })).toBeVisible();
      await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);
      // The buttons are for pointers; the next stop after the photos is the card's menu.
      await page.keyboard.press("Tab");
      await expect(dogwood.getByRole("button", { name: "More actions for 118 Dogwood Hollow Rd" })).toBeFocused();
    });
  });
});
