import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedHousehold, type SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

type Household = Awaited<ReturnType<typeof seedHousehold>>;

// Records and aborts any request that leaves the app's host.
async function blockOffHost(page: Page) {
  const outbound: string[] = [];
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") {
      outbound.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  return outbound;
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

function sectionNav(page: Page) {
  return page.getByRole("navigation", { name: "Search sections" });
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let household: Household;
  let outbound: string[];

  test.beforeEach(async ({ page }) => {
    outbound = await blockOffHost(page);
    household = await seedHousehold();
  });

  test.afterEach(() => {
    expect(outbound).toEqual([]);
  });

  test("phone tab bar gives the buyer five 44px tabs with Homes current", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    const nav = sectionNav(page);
    await expect(nav).toBeVisible();
    const names = ["Homes", "Offers", "Add home", "Brief", "People"];
    await expect(nav.getByRole("link")).toHaveCount(names.length);
    for (const name of names) {
      const link = nav.getByRole("link", { name, exact: true });
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      if (!box) throw new Error(`${name} has no box`);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
    await expect(nav.getByRole("link", { name: "Homes", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("phone tab bar has no Offers tab for family", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.family);
    await page.goto(`/s/${household.searchId}`);

    const nav = sectionNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link")).toHaveCount(4);
    await expect(nav.getByRole("link", { name: /Offers/ })).toHaveCount(0);
  });

  test("phone Offers tab counts waiting requests for the realtor only", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.realtor);
    await page.goto(`/s/${household.searchId}`);
    await expect(sectionNav(page).getByRole("link", { name: "Offers, 1 waiting", exact: true })).toBeVisible();

    await signInAs(context, household.cookies.partner);
    await page.goto(`/s/${household.searchId}`);
    await expect(sectionNav(page).getByRole("link", { name: "Offers", exact: true })).toBeVisible();
    await expect(sectionNav(page).getByRole("link", { name: /waiting/ })).toHaveCount(0);
  });

  test("desktop nav replaces the tab bar", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    // Both navs are in the page; only the one in the top banner is shown.
    await expect(page.getByRole("navigation", { name: "Search sections", includeHidden: true })).toHaveCount(2);
    await expect(sectionNav(page)).toHaveCount(1);
    const banner = page.getByRole("banner");
    const nav = banner.getByRole("navigation", { name: "Search sections" });
    await expect(nav).toBeVisible();
    for (const name of ["Homes", "Offers", "Brief", "People"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    // The legacy homes page has its own Add home link in <main>; this one is the nav's.
    await expect(banner.getByRole("link", { name: "Add home", exact: true })).toBeVisible();
    await expect(banner.getByRole("link", { name: /Lake Norman search/ })).toBeVisible();
  });

  test("account menu signs out to the login page", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    await page.getByRole("button", { name: "Your account, Bea" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // Bea is in one search, so "/" would send her straight back here.
    await expect(menu.getByRole("menuitem", { name: "All searches" })).toHaveCount(0);
    const signOut = menu.getByRole("menuitem", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await signOut.click();
    await expect(page).toHaveURL(`${appOrigin}/login`);
  });

  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`frame has no serious or critical axe violations on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, household.cookies.realtor);
      await page.goto(`/s/${household.searchId}`);
      await expect(sectionNav(page)).toBeVisible();

      const results = await new AxeBuilder({ page }).include("header").include("nav").analyze();
      const blocking = results.violations
        .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
        .map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          targets: violation.nodes.map((node) => node.target.join(" ")),
        }));
      expect(blocking).toEqual([]);
    });
  }

  test("fonts are self-hosted and Geist loads", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check("16px Geist"))).toBe(true);
    const geistLoaded = await page.evaluate(() =>
      [...document.fonts].some((face) => face.family.replace(/["']/g, "") === "Geist" && face.status === "loaded"),
    );
    expect(geistLoaded).toBe(true);
  });
});
