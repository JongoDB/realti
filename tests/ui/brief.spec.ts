import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedRichBrief } from "./seed-brief";
import { seedHousehold, seedRichHousehold, type SessionCookie } from "./session";

const viewports = [
  ["phone", { width: 390, height: 844 }],
  ["desktop", { width: 1280, height: 800 }],
] as const;

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

// Listing images live off the app's host; nothing here needs them.
async function blockOffHost(page: Page) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "127.0.0.1" || host === "localhost" ? route.continue() : route.abort();
  });
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

const unsavedBar = (page: Page) => page.getByRole("form", { name: "Unsaved brief changes" });
const rooms = (page: Page, name: string) => page.getByRole("radiogroup", { name, exact: true });
const chip = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const sections = (page: Page) => page.getByRole("navigation", { name: "Search sections" });

// The server heading hydrates before the editor is interactive. Wait for the range trigger's
// actual React click handler, rather than treating a fiber on the heading as editor readiness.
async function openBrief(page: Page, rich: Rich, { editor = true } = {}) {
  await page.goto(`/s/${rich.searchId}/criteria`);
  const title = page.getByRole("heading", { level: 1, name: "Brief" });
  await expect(title).toBeVisible();
  if (!editor) return;
  const maximum = page.getByRole("button", { name: /^Maximum / });
  const desktopSheet = (page.viewportSize()?.width ?? 0) >= 768;
  await expect(maximum).toHaveAttribute("data-sheet-mode", desktopSheet ? "dialog" : "drawer");
  await expect
    .poll(() => maximum.evaluate((node) => {
      const propsKey = Object.keys(node).find((key) => key.startsWith("__reactProps"));
      const props = propsKey ? (node as unknown as Record<string, { onClick?: unknown }>)[propsKey] : undefined;
      return typeof props?.onClick === "function";
    }))
    .toBe(true);
}

// The homes list counts its piles on chips (docs/specs/ui-overhaul.md § Homes list). Until that
// list ships on this branch, the older list groups the cards under a heading per pile instead.
async function pileCount(page: Page, pile: string) {
  const counted = page.getByRole("button", { name: new RegExp(`^${pile} ?(\\d+)$`) });
  if (await counted.count()) return Number((await counted.first().innerText()).replace(pile, "").trim());
  const group = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: pile, exact: true }) });
  if (!(await group.count())) return 0;
  return group.locator(":scope > ul > li").count();
}

async function pileCounts(page: Page) {
  await expect(page.getByText("118 Dogwood Hollow Rd").first()).toBeVisible();
  return {
    worth: await pileCount(page, "Worth a look"),
    check: await pileCount(page, "Check these"),
    ruled: await pileCount(page, "Ruled out"),
  };
}

// Colors mid-transition (a segment just picked, the bar fading in) aren't what anyone reads.
async function settle(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))));
}

async function seriousViolations(page: Page) {
  await settle(page);
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

test.describe("docs/specs/ui-overhaul.md", () => {
  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
  });

  for (const [label, viewport] of viewports) {
    test.describe(label, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(viewport);
      });

      test("picking Bedrooms 3+ shows the unsaved bar, and Discard puts the brief back", async ({ page, context }) => {
        const rich = await seedRichBrief({ minBeds: null });
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);
        await expect(unsavedBar(page)).toBeHidden();
        await expect(rooms(page, "Bedrooms").getByRole("radio", { name: "Any" })).toBeChecked();

        await rooms(page, "Bedrooms").getByRole("radio", { name: "3+" }).click();
        await expect(rooms(page, "Bedrooms").getByRole("radio", { name: "3+" })).toBeChecked();
        await expect(unsavedBar(page)).toBeVisible();
        await expect(unsavedBar(page).getByText("1 unsaved change", { exact: true })).toBeVisible();

        await chip(page, "Townhouse").click();
        await expect(chip(page, "Townhouse")).toHaveAttribute("aria-pressed", "true");
        await expect(unsavedBar(page).getByText("2 unsaved changes", { exact: true })).toBeVisible();

        // The bar floats above the tab bar on phone, and bottom center on desktop.
        const barBox = await unsavedBar(page).boundingBox();
        if (!barBox) throw new Error("the bar has no box");
        if (label === "phone") {
          const tabBox = await sections(page).boundingBox();
          if (!tabBox) throw new Error("the tab bar has no box");
          expect(barBox.y + barBox.height).toBeLessThanOrEqual(tabBox.y);
          expect(barBox.width).toBeCloseTo(viewport.width - 24, 0);
        } else {
          expect(barBox.width).toBeLessThanOrEqual(640);
          expect(barBox.x + barBox.width / 2).toBeCloseTo(viewport.width / 2, 0);
        }

        await unsavedBar(page).getByRole("button", { name: "Discard" }).click();
        await expect(unsavedBar(page)).toBeHidden();
        await expect(rooms(page, "Bedrooms").getByRole("radio", { name: "Any" })).toBeChecked();
        await expect(chip(page, "Townhouse")).toHaveAttribute("aria-pressed", "false");
      });

      test("Save brief shows a toast, and the homes list scores against the new brief", async ({ page, context }) => {
        const rich = await seedRichBrief({ minBeds: null });
        await signInAs(context, rich.cookies.buyer);
        await page.goto(`/s/${rich.searchId}`);
        expect(await pileCounts(page)).toEqual({ worth: 2, check: 1, ruled: 1 });

        await openBrief(page, rich);
        await rooms(page, "Bedrooms").getByRole("radio", { name: "4+" }).click();
        await unsavedBar(page).getByRole("button", { name: "Save brief" }).click();
        await expect(page.getByText("Brief saved. Scores updated.")).toBeVisible();
        await expect(unsavedBar(page)).toBeHidden();

        await page.reload();
        await expect(rooms(page, "Bedrooms").getByRole("radio", { name: "4+" })).toBeChecked();

        // Brantley and Saddle Creek have 3 beds, so they are ruled out now. (On phone, Next's dev
        // tools badge sits over the Homes tab, so the links here are followed from the keyboard.)
        await sections(page).getByRole("link", { name: "Homes", exact: true }).press("Enter");
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);
        await expect.poll(() => pileCounts(page)).toEqual({ worth: 1, check: 0, ruled: 3 });
      });

      test("a search with no saved brief offers Save brief for the starter until it is saved", async ({ page, context }) => {
        const household = await seedHousehold();
        await signInAs(context, household.cookies.buyer);
        await page.goto(`/s/${household.searchId}/criteria`);
        const title = page.getByRole("heading", { level: 1, name: "Brief" });
        await expect.poll(() => title.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactFiber")))).toBe(true);
        await expect(unsavedBar(page).getByText("This brief isn't saved yet", { exact: true })).toBeVisible();
        await expect(unsavedBar(page).getByRole("button", { name: "Discard" })).toHaveCount(0);
        await unsavedBar(page).getByRole("button", { name: "Save brief" }).click();
        await expect(page.getByText("Brief saved. Scores updated.")).toBeVisible();
        await expect(unsavedBar(page)).toBeHidden();
        await page.reload();
        await expect(page.getByRole("heading", { level: 1, name: "Brief" })).toBeVisible();
        await expect(unsavedBar(page)).toHaveCount(0);
      });

      test("More rules opens in a sheet, counts what is set, and Back closes it", async ({ page, context }) => {
        const rich = await seedRichHousehold();
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);
        const row = page.getByRole("button", { name: /^More rules/ });
        await expect(row).not.toContainText("set");

        await row.click();
        const sheet = page.getByRole("dialog", { name: "More rules" });
        await expect(sheet).toBeVisible();
        await sheet.getByLabel("Year built at least").fill("1990");
        await sheet.getByLabel("Stories at least").fill("99");
        await sheet.getByLabel("Stories at least").press("Tab");
        await expect(sheet.getByText("Use a whole number from 1 to 50.")).toBeVisible();
        await sheet.getByLabel("Stories at least").fill("2");
        await expect(sheet.getByText("Use a whole number from 1 to 50.")).toBeHidden();
        await sheet.getByLabel("HOA at most a month").fill("150");
        await expect(sheet.getByLabel("HOA at most a month")).toHaveValue("150");

        await page.goBack();
        await expect(sheet).toBeHidden();
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/criteria`);
        await expect(row).toContainText("3 set");
        await expect(unsavedBar(page).getByText("3 unsaved changes", { exact: true })).toBeVisible();

        await row.click();
        await expect(sheet.getByLabel("Year built at least")).toHaveValue("1990");
        await sheet.getByRole("button", { name: "Done" }).click();
        await expect(sheet).toBeHidden();
      });

      test("price and size tiles open presets with typed entry", async ({ page, context }) => {
        const rich = await seedRichHousehold();
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);

        await page.getByRole("button", { name: "Maximum $600,000" }).click();
        const max = page.getByRole("dialog", { name: "Maximum price" });
        await expect(max).toBeVisible();
        await expect(max.getByRole("button", { name: "$600,000", exact: true })).toHaveAttribute("aria-pressed", "true");
        await max.getByRole("button", { name: "$500,000", exact: true }).click();
        await expect(max).toBeHidden();
        await expect(page.getByRole("button", { name: "Maximum $500,000" })).toBeVisible();

        await page.getByRole("button", { name: "Minimum No min" }).click();
        const min = page.getByRole("dialog", { name: "Minimum price" });
        const amount = min.getByLabel("Amount");
        await amount.fill("250000");
        await expect(amount).toHaveValue("250,000");
        await amount.press("Enter");
        await expect(min).toBeHidden();
        await expect(page.getByRole("button", { name: "Minimum $250,000" })).toBeVisible();

        await page.getByRole("button", { name: "Lot 1 acre min" }).click();
        const lot = page.getByRole("dialog", { name: "Minimum lot" });
        await lot.getByRole("button", { name: "2 acres", exact: true }).click();
        await expect(page.getByRole("button", { name: "Lot 2 acres min" })).toBeVisible();

        await page.getByRole("button", { name: "Living area No max max" }).click();
        const living = page.getByRole("dialog", { name: "Maximum living area" });
        await living.getByLabel("Square feet").fill("0");
        await living.getByLabel("Square feet").press("Tab");
        await expect(living.getByText("Use a whole number of square feet.")).toBeVisible();
        await living.getByRole("button", { name: "No max", exact: true }).click();
        await expect(living).toBeHidden();

        await expect(unsavedBar(page).getByText("3 unsaved changes", { exact: true })).toBeVisible();
      });

      test("the city, state, and ZIP tag inputs add on Enter or a comma and remove with ✕", async ({ page, context }) => {
        const rich = await seedRichHousehold();
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);

        const cities = page.getByRole("textbox", { name: "Cities" });
        await expect(cities).toHaveAttribute("placeholder", "Add a city");
        await cities.fill("Mooresville");
        await cities.press("Enter");
        await expect(page.getByRole("button", { name: "Remove Mooresville" })).toBeVisible();
        await expect(cities).toHaveValue("");
        await cities.pressSequentially("Salisbury,");
        await expect(page.getByRole("button", { name: "Remove Salisbury" })).toBeVisible();
        await expect(cities).toHaveValue("");

        await cities.fill("123");
        await cities.press("Enter");
        await expect(page.getByText("Use a city name, like Mooresville.")).toBeVisible();
        await expect(cities).toHaveValue("123");
        await cities.fill("");

        await page.getByRole("button", { name: "Remove Mooresville" }).click();
        await expect(page.getByRole("button", { name: "Remove Mooresville" })).toHaveCount(0);

        const states = page.getByRole("textbox", { name: "States" });
        await states.fill("nc");
        await states.press("Enter");
        await expect(page.getByRole("button", { name: "Remove NC" })).toBeVisible();
        const zips = page.getByRole("textbox", { name: "ZIP codes" });
        await zips.fill("28115-1234");
        await zips.press("Enter");
        await expect(page.getByRole("button", { name: "Remove 28115" })).toBeVisible();

        await expect(unsavedBar(page).getByText("3 unsaved changes", { exact: true })).toBeVisible();
      });

      for (const role of ["partner", "realtor"] as const) {
        test(`the ${role} reads the brief as sentences with no controls`, async ({ page, context }) => {
          const rich = await seedRichHousehold();
          await signInAs(context, rich.cookies[role]);
          await openBrief(page, rich, { editor: false });
          await expect(page.getByText("Only Bea can change the brief.")).toBeVisible();
          const main = page.getByRole("main");
          for (const sentence of ["Price at most $600,000", "Beds at least 3", "Lot at least 1 acre", "Home type is Single family"]) {
            await expect(main.getByText(sentence, { exact: true })).toBeVisible();
          }
          await expect(main.getByRole("button")).toHaveCount(0);
          await expect(main.getByRole("radio")).toHaveCount(0);
          await expect(main.getByRole("switch")).toHaveCount(0);
          await expect(main.getByRole("textbox")).toHaveCount(0);
          await expect(unsavedBar(page)).toHaveCount(0);
          expect(await seriousViolations(page)).toEqual([]);
        });
      }

      test("leaving with unsaved changes asks first", async ({ page, context }) => {
        const rich = await seedRichHousehold();
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);
        await rooms(page, "Bedrooms").getByRole("radio", { name: "4+" }).click();

        const homes = sections(page).getByRole("link", { name: "Homes", exact: true });
        await homes.press("Enter");
        const confirm = page.getByRole("alertdialog", { name: "Leave without saving?" });
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText("Your 1 unsaved change to the brief will be lost.");
        await confirm.getByRole("button", { name: "Keep editing" }).click();
        await expect(confirm).toBeHidden();
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/criteria`);
        await expect(rooms(page, "Bedrooms").getByRole("radio", { name: "4+" })).toBeChecked();

        await homes.press("Enter");
        await confirm.getByRole("button", { name: "Leave" }).click();
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);

        // A reload or a closed tab gets the browser's own prompt.
        await openBrief(page, rich);
        await rooms(page, "Bedrooms").getByRole("radio", { name: "5+" }).click();
        const prompt = page.waitForEvent("dialog");
        await page.close({ runBeforeUnload: true });
        const dialog = await prompt;
        expect(dialog.type()).toBe("beforeunload");
        await dialog.accept();
      });

      test("axe finds no serious or critical issues in the editor, its sheets, and the dirty bar", async ({ page, context }) => {
        const rich = await seedRichHousehold();
        await signInAs(context, rich.cookies.buyer);
        await openBrief(page, rich);
        expect(await seriousViolations(page)).toEqual([]);

        await rooms(page, "Bedrooms").getByRole("radio", { name: "4+" }).click();
        await expect(unsavedBar(page)).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);

        await page.getByRole("button", { name: /^More rules/ }).click();
        await expect(page.getByRole("dialog", { name: "More rules" })).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "More rules" })).toBeHidden();

        await page.getByRole("button", { name: "Maximum $600,000" }).click();
        await expect(page.getByRole("dialog", { name: "Maximum price" })).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
      });
    });
  }
});
