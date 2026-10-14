import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { detailCopy } from "../../lib/copy/detail";
import { housePicture } from "./pictures";
import { seedMockupList, signInAs, type RichHousehold } from "./seed-list";

// A home's gallery on its page: the phone hero, the desktop mosaic, and the full-screen viewer
// (docs/specs/listing-gallery.md § Home page), and a broken photo skipped everywhere, against the
// rich seed: Dogwood has 6 listing photos and Brantley 13.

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

    test("the hero counts each photo, credits it, and opens the viewer on it", async ({ page }) => {
      await serveImages(page);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.brantley}`);
      const count = page.locator('[data-slot="photo-count"]');
      await expect(count).toHaveText("1 / 13");
      await expect(page.locator('[data-slot="photo-credit"]')).toHaveText("Image via Zillow");
      const hero = page.getByRole("button", { name: detailCopy.openPhoto(1, 13) });
      await drag(page, hero, -260, 0);
      await expect(count).toHaveText("2 / 13");
      await page.getByRole("button", { name: detailCopy.openPhoto(2, 13) }).click();
      await expect(page.getByRole("dialog", { name: "Photos, 2 of 13" })).toBeVisible();
      const viewer = page.getByRole("dialog");
      await expect(viewer.locator('[data-slot="viewer-count"]')).toHaveText("2 / 13");
      // Touch: no buttons, no thumbnails; a swipe steps.
      await expect(viewer.getByRole("button", { name: "Next photo" })).toBeHidden();
      await expect(viewer.locator('[data-slot="viewer-thumbnails"]')).toBeHidden();
      await drag(page, viewer.getByRole("region", { name: detailCopy.photosTitle }), -260, 0);
      await expect(viewer.locator('[data-slot="viewer-count"]')).toHaveText("3 / 13");
      await expect(viewer.getByRole("link", { name: "View on Zillow" })).toBeVisible();
      expect(await blocking(page)).toEqual([]);
      await page.goBack();
      await expect(viewer).toHaveCount(0);
    });
  });

  test.describe("on a desktop", () => {
    test.use({ viewport: desktop });

    test("the mosaic's See all opens the viewer, where the arrow keys step and Esc returns focus", async ({ page }) => {
      const outbound = await serveImages(page);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.brantley}`);
      const mosaic = page.locator('[data-slot="photo-mosaic"]');
      await expect(mosaic).toHaveAttribute("data-layout", "five");
      await expect(mosaic).toBeVisible();
      expect(Math.round((await mosaic.boundingBox())?.height ?? 0)).toBe(420);
      await expect(mosaic.locator('[data-slot="photo-tile"]')).toHaveCount(5);
      const seeAll = mosaic.getByRole("button", { name: "See all 13 photos" });
      expect(await blocking(page)).toEqual([]);

      await seeAll.click();
      await expect(page.getByRole("dialog", { name: "Photos, 1 of 13" })).toBeVisible();
      const viewer = page.getByRole("dialog");
      const count = viewer.locator('[data-slot="viewer-count"]');
      await expect(count).toHaveText("1 / 13");
      await expect(viewer.getByRole("button", { name: "Previous photo" })).toBeHidden();
      await page.keyboard.press("ArrowRight");
      await expect(count).toHaveText("2 / 13");
      await page.keyboard.press("ArrowRight");
      await expect(count).toHaveText("3 / 13");
      await page.keyboard.press("ArrowLeft");
      await expect(count).toHaveText("2 / 13");
      await viewer.getByRole("button", { name: "Next photo" }).click();
      await expect(count).toHaveText("3 / 13");

      const thumbnails = viewer.locator('[data-slot="viewer-thumbnails"]');
      await expect(thumbnails.getByRole("button")).toHaveCount(13);
      expect(Math.round((await thumbnails.getByRole("button").first().boundingBox())?.height ?? 0)).toBe(64);
      await expect(thumbnails.getByRole("button", { name: detailCopy.showPhoto(3, 13) })).toHaveAttribute("aria-current", "true");
      await thumbnails.getByRole("button", { name: detailCopy.showPhoto(13, 13) }).click();
      await expect(count).toHaveText("13 / 13");
      await expect(viewer.getByRole("button", { name: "Next photo" })).toBeHidden();

      await expect(viewer.getByText("Image via Zillow")).toBeVisible();
      const site = viewer.getByRole("link", { name: "View on Zillow" });
      await expect(site).toHaveAttribute("href", /^https:\/\/www\.zillow\.com\/homedetails\/2210-Brantley-Rd/);
      await expect(site).toHaveAttribute("target", "_blank");
      await expect(site).toHaveAttribute("rel", "noopener noreferrer");
      expect(await blocking(page)).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(seeAll).toBeFocused();

      // A tile opens the viewer on its photo.
      await mosaic.getByRole("button", { name: detailCopy.openPhoto(4, 13) }).click();
      await expect(page.getByRole("dialog", { name: "Photos, 4 of 13" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(mosaic.getByRole("button", { name: detailCopy.openPhoto(4, 13) })).toBeFocused();
      expect(outbound).toEqual([]);
    });

    test("a photo that fails to load is skipped everywhere it would show", async ({ page }) => {
      const outbound = await serveImages(page, [rich.galleries.dogwood[1] ?? ""]);
      await openList(page, rich);
      const dogwood = card(page, "118 Dogwood Hollow Rd");
      await dogwood.locator('[data-slot="home-image"]').hover();
      // Photo 2 loads next to the cover, fails, and leaves: the card has 5 photos.
      await expect(dogwood.getByRole("img", { name: "118 Dogwood Hollow Rd, photo 1 of 5" })).toBeVisible();
      await expect(dogwood.getByRole("img")).toHaveCount(5);
      await dogwood.getByRole("button", { name: "Next photo" }).click();
      await expect(dogwood.getByRole("img", { name: "118 Dogwood Hollow Rd, photo 2 of 5" })).toHaveAttribute(
        "src",
        rich.galleries.dogwood[2] ?? "",
      );

      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      const mosaic = page.locator('[data-slot="photo-mosaic"]');
      await expect(mosaic.getByRole("button", { name: "See all 5 photos" })).toBeVisible();
      await expect(mosaic).toHaveAttribute("data-layout", "five");
      await mosaic.getByRole("button", { name: "See all 5 photos" }).click();
      const viewer = page.getByRole("dialog", { name: "Photos, 1 of 5" });
      await expect(viewer.locator('[data-slot="viewer-thumbnails"]').getByRole("button")).toHaveCount(5);
      expect(outbound).toEqual([]);
    });
  });
});
