import { expect, test } from "@playwright/test";
import { version } from "../../package.json";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { appOrigin } from "./env.mjs";
import { seedAccount } from "./seed-account";

test.describe("docs/specs/native-apps.md", () => {
  test("denies framing on native handoff, version and page responses for the bridge sender rule", async ({ request }) => {
    for (const [path, status] of [['/api/native/handoff?to=%2F', 303], ['/api/version', 200], ['/login', 200]] as const) {
      const response = await request.get(path, { maxRedirects: 0, headers: path.startsWith('/api/native/') ? { 'X-Realti-App': `${version}/4` } : undefined });
      expect(response.status(), path).toBe(status);
      expect(response.headers()['x-frame-options'], path).toBe('DENY');
    }
  });
  test("version is available before sign-in without caching", async ({ request }) => {
    const response = await request.get("/api/version");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toEqual({ appVersion: version, appCommit: expect.stringMatching(/^(?:[a-f0-9]{7})?$/), nativeApi: 6, minAppBuild: 0 });
  });

  test("v1 reaches its native request guard through the proxy without browser redirects or CORS", async ({ request }) => {
    const path = "/api/v1/searches/00000000-0000-0000-0000-000000000001/homes";
    for (const [headers, status, code] of [
      [{}, 403, "forbidden"],
      [{ "X-Realti-App": `${version}/4` }, 401, "unauthenticated"],
      [{ "X-Realti-App": `${version}/4`, Origin: "null" }, 403, "forbidden"],
    ] as const) {
      const response = await request.get(path, { headers, maxRedirects: 0 });
      expect(response.status()).toBe(status);
      expect(await response.json()).toEqual({ ok: false, code });
      expect(response.headers()["location"]).toBeUndefined();
      expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
      expect(response.headers()["cache-control"]).toBe("no-store");
    }
  });

  test("Account shows the iPhone version below the server version in the app", async ({ page, context }) => {
    const seeded = await seedAccount();
    await context.addCookies([{ ...seeded.devices.current, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    await context.setExtraHTTPHeaders({ "user-agent": "RealtiApp/0.3.0 (4)" });
    await page.goto("/account");
    await expect(page.getByText("iPhone app 0.3.0 (build 4)", { exact: true })).toBeVisible();
    await expect(page.getByRole("main").locator("p").last()).toHaveText("iPhone app 0.3.0 (build 4)");
  });

  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    test(`Account ends with the build version at ${width}px with ${colorScheme} preference`, async ({ page, context, request }) => {
      await page.route("**/*", (route) => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
      const seeded = await seedAccount();
      await context.addCookies([{ ...seeded.devices.current, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      const { appCommit } = await (await request.get("/api/version")).json();
      await page.goto("/account");
      const line = page.getByText(`Realti ${version}${appCommit ? ` · ${appCommit}` : ""}`, { exact: true });
      await expect(line).toBeVisible();
      await expect(page.getByRole("main").locator("p").last()).toHaveText(await line.innerText());
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.RLT141_SCREENSHOTS === "1") {
        await page.screenshot({ path: `/private/tmp/realti-rlt141-account-${width}-${colorScheme}.png`, fullPage: true });
      }
    });
  }
});

test.describe("docs/specs/visible-version.md", () => {
  async function label(request: import("@playwright/test").APIRequestContext) {
    const { appCommit } = await (await request.get("/api/version")).json();
    return `Realti ${version}${appCommit ? ` · ${appCommit}` : ""}`;
  }

  for (const [width, height] of [[390, 844], [1280, 844], [844, 390]] as const) {
    test(`sign-in shows the build version before sign-in at ${width}x${height}`, async ({ page, request }) => {
      await page.setViewportSize({ width, height });
      const text = await label(request);
      await page.goto("/login");
      const line = page.getByText(text, { exact: true });
      await expect(line).toBeVisible();
      await expect(page.getByRole("main").getByText(text, { exact: true })).toHaveCount(1);
      expect(await line.evaluate(el => el.closest("a, button"))).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.RLT188_SCREENSHOTS === "1") await page.screenshot({ path: `/private/tmp/realti-rlt188-login-${width}x${height}.png`, fullPage: true });
    });
  }

  for (const width of [390, 1280]) {

    test(`the account menu ends with the build version on a search screen at ${width}px`, async ({ page, context, request }) => {
      const seeded = await seedAccount();
      await context.addCookies([{ ...seeded.devices.current, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
      await page.setViewportSize({ width, height: 844 });
      const text = await label(request);
      await page.goto(`/s/${seeded.searchId}`);
      await page.getByRole("button", { name: /^Your account/ }).filter({ visible: true }).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByText(text, { exact: true })).toBeVisible();
      // It follows Sign out and is not a menu item, so keyboard navigation skips it.
      await expect(menu.getByRole("menuitem", { name: text })).toHaveCount(0);
      await expect(menu.getByRole("menuitem").last()).toHaveText(/sign out/i);
      if (process.env.RLT188_SCREENSHOTS === "1") {
        await page.waitForLoadState("networkidle");
        await expect.poll(async () => menu.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
        await page.screenshot({ path: `/private/tmp/realti-rlt188-menu-${width}.png` });
      }
    });
  }

  // Opens the account menu on Homes, after its open animation, without scrolling it.
  async function openMenu(page: import("@playwright/test").Page, context: import("@playwright/test").BrowserContext, width: number, height: number) {
    const seeded = await seedAccount();
    await context.addCookies([{ ...seeded.devices.current, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    await page.setViewportSize({ width, height });
    await page.goto(`/s/${seeded.searchId}`);
    await page.getByRole("button", { name: /^Your account/ }).filter({ visible: true }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect.poll(async () => menu.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
    return menu;
  }

  async function bottomOf(locator: import("@playwright/test").Locator) {
    const box = (await locator.boundingBox())!;
    return box.y + box.height;
  }

  for (const [width, height] of [[390, 844], [1280, 844]] as const) {
    test(`the account menu shows the whole version row on open, unscrolled, at ${width}x${height}`, async ({ page, context, request }) => {
      const text = await label(request);
      const menu = await openMenu(page, context, width, height);
      const line = menu.getByText(text, { exact: true });
      await expect(line).toBeVisible();
      expect(await menu.evaluate(el => el.scrollTop)).toBe(0);
      expect(await bottomOf(line)).toBeLessThanOrEqual(await bottomOf(menu));
    });
  }

  for (const [width, height] of [[844, 390], [667, 375]] as const) {
    test(`the account menu leaves the version out and stays above the tab bar at ${width}x${height}`, async ({ page, context, request }) => {
      const text = await label(request);
      const menu = await openMenu(page, context, width, height);
      const bar = page.locator('[data-slot="tab-bar"]');
      await expect(bar).toBeVisible();
      // Absent, not clipped: a short landscape screen has no room for it (Account still shows it).
      await expect(menu.getByText(text, { exact: true })).toBeHidden();
      expect(await bottomOf(menu)).toBeLessThanOrEqual((await bar.boundingBox())!.y);
      if (process.env.RLT188_SCREENSHOTS === "1") await page.screenshot({ path: `/private/tmp/realti-rlt188-menu-${width}x${height}.png` });
    });
  }

  test("the open account menu keeps clear of the tab bar after the window shrinks from desktop to landscape phone", async ({ page, context }) => {
    // At 1280 there is no tab bar; at 844x390 there is, so the menu must measure again.
    const menu = await openMenu(page, context, 1280, 844);
    await page.setViewportSize({ width: 844, height: 390 });
    const bar = page.locator('[data-slot="tab-bar"]');
    await expect(menu).toBeVisible();
    await expect.poll(async () => (await bottomOf(menu)) <= (await bar.boundingBox())!.y).toBe(true);
  });
});
