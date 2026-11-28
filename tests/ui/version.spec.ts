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

  test("the account menu stays above the phone tab bar in landscape at 844x390", async ({ page, context, request }) => {
    const seeded = await seedAccount();
    await context.addCookies([{ ...seeded.devices.current, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    await page.setViewportSize({ width: 844, height: 390 });
    const text = await label(request);
    await page.goto(`/s/${seeded.searchId}`);
    const bar = page.locator('[data-slot="tab-bar"]');
    await expect(bar).toBeVisible();
    await page.getByRole("button", { name: /^Your account/ }).filter({ visible: true }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // Wait out the open animation before measuring.
    await expect.poll(async () => menu.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
    const menuBox = (await menu.boundingBox())!, barBox = (await bar.boundingBox())!;
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(barBox.y);
    // The menu scrolls within the space left, so its last row is still reachable.
    const line = menu.getByText(text, { exact: true });
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeInViewport();
    const lineBox = (await line.boundingBox())!;
    expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(barBox.y);
    if (process.env.RLT188_SCREENSHOTS === "1") await page.screenshot({ path: `/private/tmp/realti-rlt188-menu-844x390.png` });
  });
});
