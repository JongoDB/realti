import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedSwitcher } from "./seed-rest";
import type { SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

type Seeded = Awaited<ReturnType<typeof seedSwitcher>>;

// A 1x1 PNG standing in for the seeded listing images, so a card's picture loads. Anything else
// off the app's host is aborted.
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

async function blockOffHost(page: Page, images: readonly string[]) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if (images.includes(url)) return route.fulfill({ status: 200, contentType: "image/png", body: pixel });
    if (host !== "127.0.0.1" && host !== "localhost") return route.abort();
    return route.continue();
  });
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

function card(page: Page, name: string) {
  return page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    seeded = await seedSwitcher();
    await blockOffHost(page, Object.values(seeded.images));
  });

  for (const [label, viewport] of viewports) {
    test(`an owner in two searches sees a card for each on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.buyer);
      await page.goto("/");
      await expect(page).toHaveURL(`${appOrigin}/`);
      await expect(page.getByRole("heading", { level: 1, name: "Your searches" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Create search" })).toHaveCount(0);

      const lake = card(page, "Lake Norman search");
      await expect(lake).toContainText("Buyer · 4 homes");
      await expect(lake).toContainText("1 waiting on Rae");
      // The first home with a picture: the listing image, credited.
      await expect(lake.locator("img")).toHaveAttribute("src", seeded.images.brantley);
      const asheville = card(page, "Asheville cabins");
      await expect(asheville).toContainText("Partner · 1 home");
      await expect(asheville).not.toContainText("waiting on");
      await expect(asheville.getByText("12 Laurel Ridge Rd")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      await asheville.getByRole("link").click();
      await expect(page).toHaveURL(`${appOrigin}/s/${seeded.second.searchId}`);
    });
  }

  test("a realtor with no search of their own gets the create form above their cards", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, seeded.cookies.realtor);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 2, name: "Start your own search" })).toBeVisible();
    await expect(card(page, "Lake Norman search")).toContainText("1 waiting on you");
    const form = page.getByRole("button", { name: "Create search" });
    const first = page.getByRole("listitem").first();
    expect((await form.boundingBox())?.y ?? 0).toBeLessThan((await first.boundingBox())?.y ?? 0);

    const name = page.getByLabel("Search name");
    await name.fill("x".repeat(81));
    await form.click();
    await expect(page.getByText("Check the highlighted fields and try again.")).toBeVisible();
    await expect(name).toHaveValue("x".repeat(81));
    await expect(name).toHaveAttribute("aria-invalid", "true");
    expect(await blockingViolations(page)).toEqual([]);

    await name.fill("Rae's own search");
    await form.click();
    await expect(page).toHaveURL(new RegExp(`${appOrigin}/s/[0-9a-f-]{36}$`));
    // Rae now owns a search and is in others, so "/" lists them all, with no create form.
    await page.goto("/");
    await expect(page.getByRole("listitem")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Create search" })).toHaveCount(0);
  });

  for (const [label, viewport] of viewports) {
    test(`someone in no search starts one on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.extra.newcomer);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Start a search" })).toBeVisible();
      await expect(page.getByRole("listitem")).toHaveCount(0);
      expect(await blockingViolations(page)).toEqual([]);
      await page.getByLabel("Search name").fill("Nia's first search");
      await page.getByRole("button", { name: "Create search" }).click();
      await expect(page).toHaveURL(new RegExp(`${appOrigin}/s/[0-9a-f-]{36}$`));
      // Owning one search and no other, "/" goes straight to it.
      const own = page.url();
      await page.goto("/");
      await expect(page).toHaveURL(own);
    });
  }

  test("signed out, / goes to sign in", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(`${appOrigin}/login`);
  });
});
