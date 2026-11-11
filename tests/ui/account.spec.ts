import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { countSessions, seedAccount } from "./seed-account";
import type { SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

type Seeded = Awaited<ReturnType<typeof seedAccount>>;

async function blockOffHost(page: Page) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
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

function region(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

function deviceRows(page: Page) {
  return region(page, "Devices").getByRole("listitem");
}

test.describe("docs/specs/sign-in-and-account.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    seeded = await seedAccount();
  });

  for (const [label, viewport] of viewports) {
    test(`the Account page shows Profile, Passkeys, and Devices on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.devices.current);
      await page.goto("/account");

      await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
      await expect(page.getByRole("main").getByRole("link", { name: "All searches" })).toHaveAttribute("href", "/");
      await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Search sections" })).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Profile", "Passkeys", "Devices"]);

      const profile = region(page, "Profile");
      await expect(profile.getByLabel("Display name")).toHaveValue("Bea");
      await expect(profile.getByText("Everyone in your searches sees this name. Leave it blank to show your email.")).toBeVisible();
      await expect(profile.getByText("buyer@example.com", { exact: true })).toBeVisible();
      await expect(profile.getByRole("textbox")).toHaveCount(1);

      // This device first, then the most recently active. The expired session isn't listed.
      await expect(deviceRows(page)).toHaveText([
        /^Safari on iPhone\s*This device\s*Active now$/,
        /^Chrome on Mac\s*Active 4[01] minutes ago\s*Sign out$/,
        /^Firefox on Windows\s*Active [A-Z][a-z]{2} \d{1,2}(, \d{4})?\s*Sign out$/,
      ]);
      await expect(page.getByText("203.0.113.9")).toHaveCount(0);
      await expect(region(page, "Devices").getByRole("button", { name: "Sign out of all other devices" })).toBeVisible();
      for (const target of await page.getByRole("main").getByRole("button").all()) {
        expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      // One column, with no page scroll sideways.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      expect(await blockingViolations(page)).toEqual([]);
    });

    test(`the display name saves from the Account page on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.devices.current);
      await page.goto("/account");

      const name = region(page, "Profile").getByLabel("Display name");
      const long = "B".repeat(81);
      await name.fill(long);
      await page.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByText("Check the highlighted fields and try again.")).toBeVisible();
      await expect(name).toHaveValue(long);
      await expect(name).toHaveAttribute("aria-invalid", "true");

      await name.fill("  Beatrice Lane ");
      await page.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByText("Name saved")).toBeVisible();
      await expect(page.getByRole("button", { name: "Your account, Beatrice" })).toBeVisible();

      // Every search shows the new name.
      await page.goto(`/s/${seeded.searchId}/members`);
      await expect(region(page, "Your profile")).toHaveText(/^Your name:\s*Beatrice Lane\s*Change$/);
      await expect(region(page, "In this search").getByText("Beatrice Lane (you)")).toBeVisible();
    });

    test(`signs out another device on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.devices.current);
      await page.goto("/account");

      const mac = deviceRows(page).filter({ hasText: "Chrome on Mac" });
      // Hidden in server HTML, this control appears only after the Account page hydrates.
      // A click on a device's already-visible server HTML can otherwise be lost entirely.
      await expect(region(page, "Passkeys").getByRole("button", { name: "Add a passkey" })).toBeVisible();
      await mac.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByText("Signed out of Chrome on Mac")).toBeVisible();
      await expect(deviceRows(page)).toHaveCount(2);
      await expect(mac).toHaveCount(0);
      await expect(region(page, "Devices").getByRole("heading", { name: "Devices" })).toBeFocused();
      expect(await countSessions(seeded.bea)).toBe(2);

      // That browser is signed out: its next visit goes to sign in.
      await signInAs(context, seeded.devices.mac);
      await page.goto("/account");
      await expect(page).toHaveURL(/\/login(\?|$)/);
    });

    test(`signs out of all other devices on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.devices.current);
      await page.goto("/account");

      await expect(region(page, "Passkeys").getByRole("button", { name: "Add a passkey" })).toBeVisible();
      await page.getByRole("button", { name: "Sign out of all other devices" }).click();
      await expect(page.getByText("Signed out of 2 devices")).toBeVisible();
      await expect(deviceRows(page)).toHaveText([/^Safari on iPhone\s*This device\s*Active now$/]);
      await expect(page.getByRole("button", { name: "Sign out of all other devices" })).toHaveCount(0);
      expect(await countSessions(seeded.bea)).toBe(1);

      // This device stays signed in.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
    });
  }

  test("a visitor with no session goes to sign in and comes back to /account", async ({ page }) => {
    await page.goto("/account");
    await expect(page).toHaveURL(`${appOrigin}/login?callbackUrl=%2Faccount`);
  });

  test("shows the email in place of a name it doesn't have", async ({ page, context }) => {
    seeded = await seedAccount({ named: false });
    await signInAs(context, seeded.devices.current);
    await page.goto("/account");
    await expect(region(page, "Profile").getByLabel("Display name")).toHaveValue("");
    await expect(page.getByRole("button", { name: "Your account, buyer" })).toBeVisible();
  });
});
