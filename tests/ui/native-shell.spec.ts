import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { ageSession } from "./seed-account";
import { seedHousehold } from "./session";

type ShellWindow = Window & { shellMessages: unknown[] };
const messages = (page: Page) => page.evaluate(() => (window as unknown as ShellWindow).shellMessages);
const shellAgent = "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)";

test.describe("docs/specs/native-apps.md", () => {
  test("routes native navigation with decimal filters, encoded query values and fragments", async ({ browser }) => {
    const seeded = await seedHousehold();
    const context = await browser.newContext({ userAgent: shellAgent });
    await context.addCookies([{ ...seeded.cookies.buyer, url: appOrigin }]);
    const page = await context.newPage();
    await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
    const base = `/s/${seeded.searchId}`;
    await page.goto(base);
    await expect.poll(() => page.evaluate(() => typeof window.__realti?.navigate)).toBe("function");
    for (const path of [`${base}?minBaths=1.5`, `${base}/homes/${seeded.homeId}#comments`]) {
      await page.evaluate(path => window.__realti?.navigate(path, "push"), path);
      await expect(page).toHaveURL(`${appOrigin}${path}`);
    }
    await page.evaluate(path => window.__realti?.navigate(path, "push"), `${base}?q=Main%20St`);
    await expect(page).toHaveURL(url => url.pathname === base && url.searchParams.get("q") === "Main St");
    await context.close();
  });

  test("with a RealtiApp/ User-Agent the web tab bar is hidden and the page posts the role's nav items", async ({ browser }) => {
    const seeded = await seedHousehold();
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      const context = await browser.newContext({ userAgent: shellAgent, viewport: { width: 390, height: 844 } });
      await context.addCookies([{ ...seeded.cookies[role], url: appOrigin }]);
      await context.addInitScript(() => {
        const messages: unknown[] = [];
        Object.assign(window, { shellMessages: messages, ReactNativeWebView: { postMessage: (message: string) => messages.push(JSON.parse(message)) } });
      });
      const page = await context.newPage();
      await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
      await page.goto(`/s/${seeded.searchId}`);
      await expect(page.locator('[data-slot="tab-bar"]')).toBeHidden();
      await expect(page.locator('[data-slot="tab-bar-spacer"]')).toBeHidden();
      const base = `/s/${seeded.searchId}`;
      const items = [
        { key: "homes", label: "Homes", href: base, current: true },
        ...(role === "family" ? [] : [{ key: "offers", label: "Offers", href: `${base}/offers`, current: false, ...(role === "realtor" ? { badge: 1 } : {}) }]),
        { key: "add", label: "Add home", href: `${base}/homes/new`, current: false },
        ...(role === "family" ? [] : [{ key: "plan", label: "Plan", href: `${base}/plan`, current: false }]),
        { key: "brief", label: "Brief", href: `${base}/criteria`, current: false },
      ];
      await expect.poll(() => messages(page)).toContainEqual({ version: 1, type: "chrome", nav: items });
      const people = page.locator('[data-slot="app-header"]').getByRole("link", { name: "People", exact: true });
      await expect(people).toBeVisible();
      await expect(people).toHaveAttribute("href", `${base}/members`);
      await expect(people.locator('[data-slot="avatar"]')).toHaveCount(3);

      await context.close();
    }
  });

  test("suppresses the web passkey offer on searches and the switcher, while browsers still offer it", async ({ browser }) => {
    const seeded = await seedHousehold();
    for (const shell of [true, false]) {
      for (const path of [`/s/${seeded.searchId}`, "/"]) {
        const context = await browser.newContext({ ...(shell ? { userAgent: shellAgent } : {}) });
        await context.addCookies([
          { ...seeded.cookies.family, url: appOrigin },
          { name: "better-auth.last_used_login_method", value: "magic-link", url: appOrigin },
        ]);
        await context.addInitScript(() => {
          Object.assign(window, { authenticatorChecks: 0 });
          PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => {
            (window as unknown as { authenticatorChecks: number }).authenticatorChecks++;
            return true;
          };
        });
        const page = await context.newPage();
        await page.goto(path);
        const offer = page.getByRole("dialog", { name: "Sign in faster next time" });
        if (shell) {
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(page.locator('[data-shell="ios"]')).toHaveCount(1);
          await expect(offer).toHaveCount(0);
          expect(await page.evaluate(() => (window as unknown as { authenticatorChecks: number }).authenticatorChecks)).toBe(0);
        } else await expect(offer).toBeVisible();
        await context.close();
      }
    }
  });

  test("falls back to browser passkey registration when an app User-Agent has no bridge", async ({ browser }) => {
    const seeded = await seedHousehold();
    const context = await browser.newContext({ userAgent: "Mozilla/5.0 RealtiApp/0.3.0-rc.1 (12)" });
    await context.addCookies([{ ...seeded.cookies.buyer, url: appOrigin }]);
    const page = await context.newPage();
    let registrations = 0;
    await page.route("**/api/auth/passkey/**", route => {
      registrations++;
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "TEST_CANCELLED", message: "Test registration stopped" }) });
    });
    await page.goto("/account");
    await expect(page.getByText(/iPhone app 0\.3\.0-rc\.1/)).toBeVisible();
    await page.getByRole("button", { name: "Add a passkey", exact: true }).click();
    await expect.poll(() => registrations).toBe(1);
    await context.close();
  });

  test("routes native commands, clears chrome on sub-pages and Account, and sends share, vote and passkey messages", async ({ browser }) => {
    const seeded = await seedHousehold();
    await ageSession(seeded.cookies.buyer, 2 * 24 * 60 * 60 * 1000);
    const context = await browser.newContext({ userAgent: shellAgent, hasTouch: true, viewport: { width: 390, height: 844 } });
    await context.addCookies([{ ...seeded.cookies.buyer, url: appOrigin }]);
    await context.addInitScript(() => {
      const shellMessages: unknown[] = [];
      Object.assign(window, { shellMessages, ReactNativeWebView: { postMessage: (value: string) => shellMessages.push(JSON.parse(value)) } });
    });
    const page = await context.newPage();
    await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
    const base = `/s/${seeded.searchId}`;
    await page.goto(base);
    await expect.poll(() => page.evaluate(() => !!window.__realti)).toBe(true);
    const card = page.getByRole("article", { includeHidden: true }).first();
    const mediumCount = () => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string; kind?: string }).type === "haptic" && (m as { kind?: string }).kind === "medium").length);
    for (const [index, entry] of ["more", "right", "hold"].entries()) {
      if (entry === "more") await card.getByRole("button", { name: /^More actions for / }).click();
      if (entry === "right") await card.click({ button: "right" });
      if (entry === "hold") {
        const target = card.getByText("Price not entered", { exact: true });
        await target.scrollIntoViewIfNeeded();
        const box = await target.boundingBox();
        if (!box) throw new Error("No hold target");
        const cdp = await context.newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
        await page.waitForTimeout(600);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
      }
      await expect(page.getByRole("menu")).toBeVisible();
      await expect.poll(mediumCount).toBe(index + 1);
      // WebKit may follow the hold with contextmenu; an already-open panel must not buzz twice.
      await card.dispatchEvent("contextmenu");
      expect(await mediumCount()).toBe(index + 1);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const selection = page.locator('[data-slot="home-select-bar"]');
    await expect(selection).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string }).type === "chrome").at(-1))).toEqual({ version: 1, type: "chrome", nav: null });
    await card.dispatchEvent("contextmenu");
    await expect(page.getByRole("menu")).toHaveCount(0);
    expect(await mediumCount()).toBe(3);
    await selection.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string }).type === "chrome").at(-1))).toMatchObject({ nav: expect.arrayContaining([expect.objectContaining({ key: "homes" })]) });
    const frame = page.locator("[data-native-nav]");
    const originalNav = await frame.getAttribute("data-native-nav");
    for (const invalid of ["{broken", JSON.stringify([{ href: "/api/private" }])]) {
      await frame.evaluate((el, value) => el.setAttribute("data-native-nav", value), invalid);
      await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string }).type === "chrome").at(-1))).toEqual({ version: 1, type: "chrome", nav: null });
      await frame.evaluate((el, value) => el.setAttribute("data-native-nav", value!), originalNav);
      await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string }).type === "chrome").at(-1))).toMatchObject({ nav: expect.arrayContaining([expect.objectContaining({ key: "homes" })]) });
    }
    await page.getByRole("button", { name: "Yes", exact: true }).first().click();
    await expect.poll(() => messages(page)).toContainEqual({ version: 1, type: "haptic", kind: "light" });
    await page.evaluate(href => window.__realti?.navigate(href, "replace"), `${base}/settings`);
    await expect(page).toHaveURL(`${appOrigin}${base}/settings`);
    await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter(m => (m as { type: string }).type === "chrome").at(-1))).toMatchObject({ nav: expect.arrayContaining([expect.objectContaining({ key: "homes" })]) });
    await page.evaluate(href => window.__realti?.navigate(href, "replace"), `${base}/criteria`);
    await expect(page).toHaveURL(`${appOrigin}${base}/criteria`);
    await expect.poll(() => page.evaluate(() => (window as unknown as ShellWindow).shellMessages.filter((m: unknown) => (m as { type: string }).type === "chrome").at(-1))).toMatchObject({ nav: expect.arrayContaining([expect.objectContaining({ key: "brief", current: true })]) });
    await page.evaluate(href => window.__realti?.navigate(href, "push"), `${base}/homes/${seeded.homeId}`);
    await expect(page).toHaveURL(`${appOrigin}${base}/homes/${seeded.homeId}`);
    await expect.poll(() => messages(page)).toContainEqual({ version: 1, type: "chrome", nav: null });
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect.poll(() => messages(page)).toContainEqual({ version: 1, type: "share", url: page.url(), title: expect.any(String) });
    await page.evaluate(() => window.__realti?.navigate("javascript:alert(1)", "push"));
    await expect(page).toHaveURL(`${appOrigin}${base}/homes/${seeded.homeId}`);
    await page.evaluate(() => window.__realti?.refresh());
    await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
    await page.evaluate(() => { window.scrollTo(0, 500); window.__realti?.scrollTop(); });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.evaluate(() => window.__realti?.navigate("/account", "push"));
    await expect(page).toHaveURL(`${appOrigin}/account`);
    await expect(page.locator('[data-shell="ios"]')).toBeVisible();
    await expect(page.getByText("Confirm it's you", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Add a passkey", exact: true }).click();
    await expect.poll(() => messages(page)).toContainEqual({ version: 1, type: "add-passkey" });
    await context.close();
  });

  test("places Brief's save bar above the native bar without reserving the hidden web dock", async ({ browser }) => {
    const seeded = await seedHousehold();
    const context = await browser.newContext({ userAgent: shellAgent, viewport: { width: 390, height: 844 } });
    await context.addCookies([{ ...seeded.cookies.buyer, url: appOrigin }]);
    const page = await context.newPage();
    await page.goto(`/s/${seeded.searchId}/criteria`);
    const save = page.getByRole("button", { name: "Save brief", exact: true });
    await expect(save).toBeVisible();
    await expect.poll(() => save.evaluate(el => getComputedStyle(el.closest("form")!).bottom)).toBe("12px");
    await context.close();
  });

  test("keeps normal chrome and passes axe at 390 px in shell and normal modes, in light and dark preferences", async ({ browser }) => {
    const seeded = await seedHousehold();
    for (const shell of [true, false]) {
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({ ...(shell ? { userAgent: shellAgent } : {}), colorScheme, viewport: { width: 390, height: 844 } });
        await context.addCookies([{ ...seeded.cookies.buyer, url: appOrigin }]);
        const page = await context.newPage();
        await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
        await page.goto(`/s/${seeded.searchId}`);
        if (shell) await expect(page.locator('[data-slot="tab-bar"]')).toBeHidden();
        else await expect(page.locator('[data-slot="tab-bar"]')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const result = await new AxeBuilder({ page }).analyze();
        expect(result.violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        if (process.env.RLT143_SCREENSHOTS) await page.screenshot({ path: `${process.env.RLT143_SCREENSHOTS}/search-${shell ? "shell" : "normal"}-${colorScheme}-390.png` });
        await context.close();
      }
    }
  });
});
