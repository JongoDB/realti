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

// Reach the trigger as a keyboard user does. Focusing server HTML directly and immediately
// sending Enter can hydrate the menu during that key event, before Radix's document listener
// can record keyboard modality. Tab's focus event hydrates it before the activation key.
async function tabToAccount(page: Page) {
  await page.getByRole("link", { name: "Realti, home" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-slot="app-header"]').getByRole("link", { name: "People", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeFocused();
}

function sectionNav(page: Page) {
  return page.getByRole("navigation", { name: "Search sections" });
}

// After sign out nothing from the search comes back: not on Back, where Next's client router
// cache would otherwise restore the page, and not on a fresh visit.
async function expectSignedOut(page: Page, searchId: string) {
  await expect(page).toHaveURL(`${appOrigin}/login`);

  await page.goBack();
  await expect
    .poll(async () => {
      if (new URL(page.url()).pathname === "/login") return "sign in";
      const shown = (await sectionNav(page).count()) + (await page.getByText("Lake Norman search").count());
      return shown === 0 ? "nothing from the search" : "search content";
    })
    .not.toBe("search content");
  await expect(page).toHaveURL(/\/login(\?|$)/);

  await page.goto(`/s/${searchId}`);
  expect(new URL(page.url()).pathname).toBe("/login");
  await expect(sectionNav(page)).toHaveCount(0);
}

test.describe("docs/specs/plan.md · docs/specs/ui-overhaul.md", () => {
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
    const names = ["Homes", "Offers", "Add home", "Plan", "Brief"];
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
    const people = page.locator('[data-slot="app-header"]').getByRole("link", { name: "People", exact: true });
    await expect(people).toBeVisible();
    await expect(people).toHaveAttribute("href", `/s/${household.searchId}/members`);
    await expect(people.locator('[data-slot="avatar"]')).toHaveCount(3);
    const peopleBox = await people.boundingBox();
    expect(peopleBox?.width).toBeGreaterThanOrEqual(44);
    expect(peopleBox?.height).toBeGreaterThanOrEqual(44);
    await expect(nav.getByRole("link", { name: "People", exact: true })).toHaveCount(0);

  });

  test("a missing home keeps the phone header and tab bar", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}/homes/00000000-0000-4000-8000-000000000000`);
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    const nav = sectionNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "Homes", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("main").getByRole("link", { name: "Back to homes" })).toHaveAttribute(
      "href",
      `/s/${household.searchId}`,
    );
  });

  test("phone tab bar has no Offers tab for family", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.family);
    await page.goto(`/s/${household.searchId}`);

    const nav = sectionNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link")).toHaveCount(3);
    await expect(nav.getByRole("link", { name: /Offers/ })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Plan", exact: true })).toHaveCount(0);
    await page.locator('[data-slot="app-header"]').getByRole("link", { name: "People", exact: true }).click();
    await expect(page).toHaveURL(`/s/${household.searchId}/members`);
    await expect(page.getByRole("heading", { name: "People", exact: true })).toBeVisible();
    const people = page.locator('[data-slot="app-header"]').getByRole("link", { name: "People", exact: true });
    await expect(people).toHaveAttribute("aria-current", "page");
    await sectionNav(page).getByRole("link", { name: "Brief", exact: true }).click();
    await expect(people).not.toHaveAttribute("aria-current");

  });

  test("phone Offers tab counts waiting requests for the realtor only", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.realtor);
    await page.goto(`/s/${household.searchId}`);
    const offers = sectionNav(page).getByRole("link", { name: "Offers, 1 waiting", exact: true });
    await expect(offers).toBeVisible();
    // Sighted people see the count; screen readers get it once, in the name.
    const badge = offers.getByText("1", { exact: true });
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute("aria-hidden", "true");

    await page.setViewportSize(desktop);
    const desktopOffers = sectionNav(page).getByRole("link", { name: "Offers, 1 waiting", exact: true });
    await expect(desktopOffers.getByText("1", { exact: true })).toBeVisible();

    await page.setViewportSize(phone);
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
    for (const name of ["Homes", "Offers", "Plan", "Brief", "People"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    // The nav's Add home, in the banner: an empty homes list has its own Add home link in <main>.
    await expect(banner.getByRole("link", { name: "Add home", exact: true })).toBeVisible();
    // Bea owns this search and is in no other, so "/" would send her straight back here: the
    // name opens a menu with New search.
    await expect(banner.getByText("Lake Norman search", { exact: true })).toBeVisible();
    await expect(banner.getByRole("link", { name: /Lake Norman search/ })).toHaveCount(0);

    // Every target in the desktop nav is at least 44px tall (spec § Accessibility).
    const targets = [
      ...(await nav.getByRole("link").all()),
      banner.getByRole("link", { name: "Add home", exact: true }),
      banner.getByRole("link", { name: "Realti, home" }),
      banner.getByRole("button", { name: "Your account, Bea" }),
    ];
    for (const target of targets) {
      const box = await target.boundingBox();
      if (!box) throw new Error("desktop nav target has no box");
      expect(box.height, String(target)).toBeGreaterThanOrEqual(44);
    }
  });

  test("desktop nav marks the current section and has no Offers for family", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);
    const nav = page.getByRole("banner").getByRole("navigation", { name: "Search sections" });
    await expect(nav.getByRole("link", { name: "Homes", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("[aria-current]")).toHaveCount(1);

    await page.goto(`/s/${household.searchId}/members`);
    await expect(nav.getByRole("link", { name: "People", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Homes", exact: true })).not.toHaveAttribute("aria-current");

    await signInAs(context, household.cookies.family);
    await page.goto(`/s/${household.searchId}`);
    await expect(nav.getByRole("link")).toHaveCount(3);
    for (const name of ["Homes", "Brief", "People"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("banner").getByRole("link", { name: /Offers/ })).toHaveCount(0);
  });

  test("desktop switcher offers all searches and creation for a member with one", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    await signInAs(context, household.cookies.partner);
    await page.goto(`/s/${household.searchId}`);

    const switcher = page.getByRole("banner").getByRole("button", { name: "Switch search, current: Lake Norman search" });
    await expect(switcher).toBeVisible();
    expect((await switcher.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await switcher.click();
    await expect(page.getByRole("menuitem", { name: "All searches" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("menuitem", { name: "New search" })).toHaveAttribute("href", "/searches/new");
  });

  test("keyboard focus in the account menu is plainly visible", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    await tabToAccount(page);
    await page.keyboard.press("Enter");
    const settings = page.getByRole("menu").getByRole("menuitem", { name: "Search settings" });
    await expect(settings).toBeFocused();
    const style = await settings.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        outline: `${computed.outlineStyle} ${computed.outlineWidth} ${computed.outlineColor}`,
        offset: computed.outlineOffset,
        background: computed.backgroundColor,
      };
    });
    // A 2px brand ring inset into the row, on the brand tint.
    expect(style).toEqual({ outline: "solid 2px rgb(31, 78, 90)", offset: "-2px", background: "rgb(226, 236, 238)" });
  });

  test("focus scrolls clear of the phone tab bar, and only where there is one", async ({ page, context }) => {
    await signInAs(context, household.cookies.buyer);
    const scrollPadding = () => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom);

    await page.setViewportSize(phone);
    await page.goto(`/s/${household.searchId}`);
    await expect(sectionNav(page)).toBeVisible();
    expect(await scrollPadding()).toBe("84px");

    await page.setViewportSize(desktop);
    expect(await scrollPadding()).toBe("auto");
  });

  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`account menu lists the account, settings, and sign out on ${label}`, async ({ page, context }, testInfo) => {
      await page.setViewportSize(viewport);
      await signInAs(context, household.cookies.buyer);
      await page.goto(`/s/${household.searchId}`);

      await page.getByRole("button", { name: "Your account, Bea" }).click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByText("Bea", { exact: true })).toBeVisible();
      await expect(menu.getByText("buyer@example.com", { exact: true })).toBeVisible();
      const settings = menu.getByRole("menuitem", { name: "Search settings" });
      await expect(settings).toHaveAttribute("href", `/s/${household.searchId}/settings`);
      await expect(menu.getByRole("menuitem", { name: "What's new", exact: true })).toHaveAttribute("href", `/notifications?searchId=${household.searchId}#updates`);
      await expect(menu.getByRole("menuitem", { name: "Account" })).toHaveAttribute("href", "/account");
      await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
      // Bea owns this search and is in no other, so "/" would send her straight back here.
      await expect(menu.getByRole("menuitem", { name: "All searches" })).toHaveCount(0);
      await expect(menu.getByRole("menuitem")).toHaveText(["Search settings", "What's new", "Account", "Sign out"]);

      // Let the menu finish fading in: mid-fade, its text is genuinely low contrast.
      await menu.evaluate((element) =>
        Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
      );
      const results = await new AxeBuilder({ page }).include('[role="menu"]').analyze();
      const blocking = results.violations
        .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
        .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
      expect(blocking).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`frame-account-${label}.png`) });
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();

      // Pat's only search is Bea's, so "/" lists it: All searches shows for her.
      await signInAs(context, household.cookies.partner);
      await page.goto(`/s/${household.searchId}`);
      await page.getByRole("button", { name: "Your account, Pat" }).click();
      await expect(menu.getByText("partner@example.com", { exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "All searches" })).toHaveAttribute("href", "/");
      await expect(menu.getByRole("menuitem")).toHaveText(["All searches", "Search settings", "What's new", "Account", "Sign out"]);
    });
  }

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
    await expectSignedOut(page, household.searchId);
  });

  test("account menu signs out from the keyboard", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    await tabToAccount(page);
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["Search settings", "What's new", "Account", "Sign out"]);
    await expect(menu.getByRole("menuitem", { name: "Search settings", exact: true })).toBeFocused();
    await expect(menu.getByRole("menuitem", { name: "Search settings", exact: true })).toHaveAttribute("href", `/s/${household.searchId}/settings`);
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "What's new", exact: true })).toBeFocused();
    await expect(menu.getByRole("menuitem", { name: "What's new", exact: true })).toHaveAttribute("href", `/notifications?searchId=${household.searchId}#updates`);
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Account", exact: true })).toBeFocused();
    await expect(menu.getByRole("menuitem", { name: "Account", exact: true })).toHaveAttribute("href", "/account");
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expectSignedOut(page, household.searchId);
  });

  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`frame has no serious or critical axe violations on ${label}`, async ({ page, context }, testInfo) => {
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
      await page.screenshot({ path: testInfo.outputPath(`frame-axe-${label}.png`) });
    });
  }

  test("fonts are self-hosted and Geist and Bricolage load", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}`);

    await page.evaluate(() => document.fonts.ready);
    for (const family of ["Geist", "Bricolage Grotesque"]) {
      expect(await page.evaluate((name) => document.fonts.check(`16px ${name}`), family), family).toBe(true);
      // check() is also true when no face has the name at all, so look for a loaded face too.
      const loaded = await page.evaluate(
        (name) => [...document.fonts].some((face) => face.family.replace(/["']/g, "") === name && face.status === "loaded"),
        family,
      );
      expect(loaded, family).toBe(true);
    }
  });
});

test.describe("docs/specs/sign-in-and-account.md", () => {
  let household: Household;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    household = await seedHousehold();
  });

  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`the account menu's Account item opens the Account page on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, household.cookies.buyer);
      await page.goto(`/s/${household.searchId}`);
      await page.getByRole("button", { name: "Your account, Bea" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Account" }).click();
      await expect(page).toHaveURL(`${appOrigin}/account`);
      await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();

      // The switcher's menu has it too, above Sign out.
      await signInAs(context, household.cookies.partner);
      await page.goto("/");
      await page.getByRole("button", { name: "Your account, Pat" }).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText(["What's new", "Account", "Sign out"]);
      await expect(menu.getByRole("menuitem", { name: "What's new", exact: true })).toHaveAttribute("href", "/notifications#updates-scope-title");
      await menu.getByRole("menuitem", { name: "Account" }).click();
      await expect(page).toHaveURL(`${appOrigin}/account`);
      await expect(page.getByRole("button", { name: "Your account, Pat" })).toBeVisible();
    });
  }
});
