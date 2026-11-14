import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { deleteHomes } from "../../lib/homes/commands";
import { seedMockupList, serveListImages, signInAs, type RichHousehold } from "./seed-list";

const street = "118 Dogwood Hollow Rd";
const other = "2210 Brantley Rd";
function bar(page: Page) { return page.locator('[data-slot="home-select-bar"]'); }
async function axe(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.map((v) => ({ id: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target) }))).toEqual([]);
}
async function settled(page: Page) {
  await page.locator("body").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
}

test.describe("docs/specs/search-management.md", () => {
  let rich: RichHousehold;
  let outbound: string[];
  test.beforeEach(async ({ page, context }) => {
    outbound = await serveListImages(page);
    rich = await seedMockupList();
    await signInAs(context, rich.cookies.buyer);
  });
  test.afterEach(() => { expect(outbound).toEqual([]); });

  for (const width of [390, 1280]) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`select, select all, partial removal and axe at ${width} in ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.goto(`/s/${rich.searchId}`);
        await page.getByRole("button", { name: "Select", exact: true }).click();
        await expect(page.getByRole("checkbox", { name: `Select ${street}`, exact: true })).toBeFocused();
        await expect(bar(page).getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
        if (width === 390) await expect(page.locator('[data-slot="tab-bar"]')).toBeHidden();
        await page.getByRole("checkbox", { name: `Select ${street}`, exact: true }).check();
        await expect(page.getByRole("article", { name: street, exact: true }).getByRole("link")).toHaveCount(0);
        await bar(page).getByRole("button", { name: "Select all", exact: true }).click();
        await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(4);
        await bar(page).getByRole("button", { name: "Clear selection", exact: true }).click();
        await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
        await bar(page).getByRole("button", { name: "Select all", exact: true }).click();
        await settled(page);
        await axe(page);
        const scratch = process.env.RLT135_SCREENSHOT_DIR;
        if (scratch) {
          await mkdir(scratch, { recursive: true });
          await page.screenshot({ path: path.join(scratch, `select-${width}-${colorScheme}.png`) });
        }
        await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
        const dialog = page.getByRole("alertdialog");
        await expect(dialog.getByRole("heading", { name: "Remove 3 homes?" })).toBeVisible();
        await expect(dialog.getByText("1 selected home has an offer request and will stay.")).toBeVisible();
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await settled(page);
        await axe(page);
        if (scratch) await page.screenshot({ path: path.join(scratch, `confirm-${width}-${colorScheme}.png`) });
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(bar(page).getByRole("button", { name: "Remove", exact: true })).toBeFocused();
        await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Remove 3 homes", exact: true }).click();
        await expect(bar(page)).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1, name: "Homes" })).toBeFocused();
        await expect(page.getByRole("main").getByRole("article")).toHaveCount(1);
        await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Removed 3 homes. 1 home stays. A request was already sent." })).toBeVisible();
        await axe(page);
      });
    }
  }
  test("keyboard menu enters with this card selected; nothing to remove, Cancel and Escape restore focus", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    const more = page.getByRole("button", { name: `More actions for ${street}`, exact: true });
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Select", exact: true }).focus();
    await page.keyboard.press("Enter");
    const checkbox = page.getByRole("checkbox", { name: `Select ${street}`, exact: true });
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeFocused();
    await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Nothing to remove" })).toBeVisible();
    await expect(dialog.getByText("The selected home has an offer request, so it stays.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Remove", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Select", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByRole("checkbox", { name: `Select ${other}`, exact: true }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("checkbox", { name: `Select ${other}`, exact: true })).toBeChecked();
    await bar(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "Select", exact: true })).toBeFocused();
  });
  test("search and piles drop homes they hide from the selection", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await bar(page).getByRole("button", { name: "Select all", exact: true }).click();
    await page.getByRole("searchbox").fill("Dogwood");
    await expect(bar(page).getByRole("status")).toHaveText("1 selected");
    await page.getByRole("searchbox").fill("");
    await expect(bar(page).getByRole("status")).toHaveText("1 selected");
    await page.getByRole("group", { name: "Show", exact: true }).getByRole("button", { name: /^Your turn/ }).click();
    await expect(bar(page).getByRole("status")).toHaveText("0 selected");
  });
  for (const role of ["family", "realtor"] as const) {
    test(`${role} has no Select and the server refuses the batch`, async ({ page, context }) => {
      await signInAs(context, rich.cookies[role]);
      await page.goto(`/s/${rich.searchId}`);
      await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: `More actions for ${street}`, exact: true }).click();
      await expect(page.getByRole("menuitem", { name: "Select", exact: true })).toHaveCount(0);
      expect(await deleteHomes(rich.users[role], rich.searchId, [rich.homes.dogwood])).toEqual({ ok: false, code: "forbidden" });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await axe(page);
    });
  }
  test("a home removed by someone else is reported by the single action response", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await bar(page).getByRole("button", { name: "Select all", exact: true }).click();
    expect(await deleteHomes(rich.users.partner, rich.searchId, [rich.homes.brantley])).toMatchObject({ ok: true });
    await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove 3 homes", exact: true }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Removed 2 homes. 1 home stays. A request was already sent. 1 home was already removed." })).toBeVisible();
    await expect(page.getByRole("main").getByRole("article")).toHaveCount(1);
  });
  test("a rolled-back removal keeps the selection and reports that nothing was removed", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: `Select ${other}`, exact: true }).check();
    await getDb().execute(sql`create function rlt135_refuse_home_delete() returns trigger language plpgsql as $$ begin raise exception 'fixture'; end $$`);
    await getDb().execute(sql`create trigger rlt135_refuse_home_delete before delete on homes for each row execute function rlt135_refuse_home_delete()`);
    try {
      await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Remove 1 home", exact: true }).click();
      await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Couldn't remove this home. Nothing was removed." })).toBeVisible();
      await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: `Select ${other}`, exact: true })).toBeChecked();
      await expect(page.getByRole("checkbox")).toHaveCount(4);
    } finally {
      await getDb().execute(sql`drop trigger rlt135_refuse_home_delete on homes`);
      await getDb().execute(sql`drop function rlt135_refuse_home_delete()`);
    }
  });
  test("transport failure retains the selection and asks for a reload", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: `Select ${other}`, exact: true }).check();
    await page.route("**/s/**", (route) => route.request().method() === "POST" && route.request().headers()["next-action"] ? route.abort() : route.continue());
    await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove 1 home", exact: true }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Couldn't confirm the result. Reload to see the list." })).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: `Select ${other}`, exact: true })).toBeChecked();
  });

  test("entry focus happens once and Cancel after an empty filter has a focus destination", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const search = page.getByRole("searchbox");
    await search.fill("Brantley");
    await search.fill("");
    await expect(search).toBeFocused();
    await search.fill("no such home");
    await expect(bar(page).getByRole("status")).toHaveText("0 selected");
    await bar(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(search).toBeFocused();
  });

  test("Escape in search clears its text and keeps select mode", async ({ page }) => {
    await page.goto(`/s/${rich.searchId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const search = page.getByRole("searchbox");
    await search.fill("Dogwood");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(bar(page)).toBeVisible();
  });
  for (const width of [1280, 1440]) {
    test(`the desktop select bar follows its list column with a classic scrollbar at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/s/${rich.searchId}`);
      await page.addStyleTag({ content: "html { overflow-y: scroll; scrollbar-gutter: stable; } ::-webkit-scrollbar { width: 18px; }" });
      // Mac Chromium may overlay scrollbars. Reserve the same layout gutter in that case.
      if (await page.evaluate(() => window.innerWidth === document.documentElement.clientWidth)) {
        await page.addStyleTag({ content: "html { width: calc(100% - 18px); }" });
      }
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const column = page.getByRole("main").getByRole("article").first().locator("..").locator("..");
      const columnBox = await column.boundingBox();
      const barBox = await bar(page).boundingBox();
      expect(columnBox).not.toBeNull();
      expect(barBox).not.toBeNull();
      expect(Math.abs(barBox!.x - columnBox!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(barBox!.width - columnBox!.width)).toBeLessThanOrEqual(1);
      expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(900);
      await axe(page);
      const scratch = process.env.RLT135_SCREENSHOT_DIR;
      if (scratch) {
        await mkdir(scratch, { recursive: true });
        await page.screenshot({ path: path.join(scratch, `selection-bar-${width}-review.png`) });
      }
    });
  }

});
