import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createSearch } from "../../lib/searches/create-search";
import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import { appOrigin } from "./env.mjs";
import { seedRichHousehold } from "./session";

const scratch = process.env.E2E_SCREENSHOT_DIR ?? join(tmpdir(), "rlt134b-scratch/screenshots");
const cap = "You own 5 searches, the most one person can own. Rename one you no longer use.";
async function accessible(page: Page) {
  const axe = new AxeBuilder({ page });
  // Match the account menu proof: Radix makes the background aria-hidden while
  // a modal menu is open. Audit that overlay, and the full page when closed.
  if (await page.getByRole("menu").count()) axe.include('[role="menu"]');
  expect((await axe.analyze()).violations).toEqual([]);
}
async function capture(page: Page, name: string) {
  await mkdir(scratch, { recursive: true });
  await page.screenshot({ path: `${scratch}/${name}.png`, fullPage: true, animations: "disabled" });
  await accessible(page);
}

test.describe("docs/specs/search-management.md", () => {
  for (const width of [390, 1280]) for (const theme of ["light", "dark"] as const) {
    test(`create, list, switch and cap at ${width}px ${theme}`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme });
      await page.route("**/*", route => {
        const host = new URL(route.request().url()).hostname;
        return ["127.0.0.1", "localhost"].includes(host) ? route.continue() : route.abort();
      });
      const f = await seedRichHousehold();
      await context.addCookies([{ ...f.cookies.buyer, url: appOrigin, httpOnly: true, sameSite: "Lax" }]);
      const created = await createSearch(f.users.partner, "Weekend search");
      if (!created.ok) throw new Error(created.code);
      await getDb().insert(memberships).values({ userId: f.users.buyer, searchId: created.searchId, role: "family" });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Searches you own" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Shared with you" })).toBeVisible();
      await expect(page.getByText("Shared by Pat")).toBeVisible();
      await capture(page, `searches-${width}-${theme}`);
      await page.getByRole("link", { name: "New search", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "New search" })).toBeVisible();
      await capture(page, `new-search-${width}-${theme}`);
      await page.getByLabel("Search name").fill("   ");
      await page.getByRole("button", { name: "Create search", exact: true }).click();
      await expect(page.getByLabel("Search name")).toBeFocused();
      await expect(page.getByRole("alert").filter({ hasText: "Check the highlighted fields and try again." })).toBeVisible();
      await page.getByLabel("Search name").fill("City search");
      await page.getByRole("button", { name: "Create search", exact: true }).click();
      await expect(page).toHaveURL(/\/s\/[0-9a-f-]+$/);
      const cityPath = new URL(page.url()).pathname;
      const switcher = page.getByRole("button", { name: /Switch search, current: City search/ });
      await switcher.focus();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem", { name: "City search", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(menu.getByText("Searches you own")).toBeVisible();
      await expect(menu.getByText("Shared with you")).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "All searches" })).toBeVisible();
      await capture(page, `switcher-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(switcher).toBeFocused();
      await switcher.click();
      await menu.getByRole("menuitem", { name: "All searches", exact: true }).click();
      // Exercise client navigation back to a previously visited list after a
      // Server Action, rather than hiding a stale list behind a fresh page.goto.
      await expect(page.getByRole("heading", { name: "City search", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Lake Norman search", exact: true })).toBeVisible();
      await page.getByRole("link", { name: /City search/ }).click();
      await switcher.click();
      await menu.getByRole("menuitem", { name: "Lake Norman search", exact: true }).click();
      await expect(page).toHaveURL(`${appOrigin}/s/${f.searchId}`);
      for (const name of ["Mountains", "Coast", "Near family"]) expect(await createSearch(f.users.buyer, name)).toMatchObject({ ok: true });
      await page.goto("/");
      await expect(page.getByRole("link", { name: "New search", exact: true })).toHaveCount(0);
      await expect(page.getByText(cap)).toBeVisible();
      await capture(page, `search-cap-${width}-${theme}`);
      await page.goto("/searches/new");
      await expect(page.getByLabel("Search name")).toHaveCount(0);
      await expect(page.getByText(cap)).toBeVisible();
      await capture(page, `new-search-cap-${width}-${theme}`);
      await page.goto(cityPath);
      await page.getByRole("button", { name: /Switch search, current: City search/ }).click();
      await expect(page.getByRole("menuitem", { name: cap })).toHaveAttribute("aria-disabled", "true");
      await capture(page, `switcher-cap-${width}-${theme}`);
    });
  }

  test("a single-search owner can create from the menu on every desktop screen and the phone homes header", async ({ page, context }) => {
    const f = await seedRichHousehold();
    await context.addCookies([{ ...f.cookies.buyer, url: appOrigin, httpOnly: true, sameSite: "Lax" }]);
    await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
    await page.setViewportSize({ width: 1280, height: 844 });
    for (const path of ["", "/criteria", "/members", "/homes/new", `/homes/${f.homes.dogwood}`]) {
      await page.goto(`/s/${f.searchId}${path}`);
      await page.getByRole("button", { name: /Switch search, current: Lake Norman search/ }).click();
      await expect(page.getByRole("menuitem", { name: "New search" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "All searches" })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/s/${f.searchId}`);
    await page.getByRole("button", { name: /Switch search, current: Lake Norman search/ }).click();
    await expect(page.getByRole("menuitem", { name: "New search" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "All searches" })).toHaveCount(0);
  });
});
