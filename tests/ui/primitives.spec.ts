import { expect, test, type Page } from "@playwright/test";

// app/%5F_e2e/primitives: a test-only page, served only when the dev server runs with E2E=1.
const harness = "/__e2e/primitives";

const phone = { width: 390, height: 844 };

// The current entry's place in the session history (Navigation API, Chromium). A sheet adds one
// entry while open, and closing it any way at all must leave history where it started.
function historyIndex(page: Page) {
  return page.evaluate(
    () => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index,
  );
}

async function openFilters(page: Page) {
  await page.getByRole("button", { name: "Open filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet).toBeVisible();
  // Let it finish sliding in, as a person would, before reaching for the overlay above it.
  await sheet.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  return sheet;
}

test.describe("docs/specs/ui-overhaul.md", () => {
  test("a controlled segmented control with nothing selected stays that way until its parent picks", async ({
    page,
  }) => {
    await page.goto(harness);
    const group = page.getByRole("radiogroup", { name: "Controlled bedrooms", exact: true });
    await expect(group.getByRole("radio")).toHaveCount(4);
    await expect(group.getByRole("radio", { checked: true })).toHaveCount(0);

    await group.getByRole("radio", { name: "2+" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Asked for 2+" })).toBeVisible();
    await expect(group.getByRole("radio", { checked: true })).toHaveCount(0);
  });

  test("an uncontrolled segmented control keeps its own pick and never deselects", async ({ page }) => {
    await page.goto(harness);
    const group = page.getByRole("radiogroup", { name: "Uncontrolled bedrooms", exact: true });
    await expect(group.getByRole("radio", { name: "Any" })).toBeChecked();

    await group.getByRole("radio", { name: "3+" }).click();
    await expect(group.getByRole("radio", { name: "3+" })).toBeChecked();
    await group.getByRole("radio", { name: "3+" }).click();
    await expect(group.getByRole("radio", { name: "3+" })).toBeChecked();
    await expect(group.getByRole("radio", { checked: true })).toHaveCount(1);
  });

  test("browser Back closes an open sheet and stays on the page", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto(harness);
    const start = await historyIndex(page);

    const sheet = await openFilters(page);
    await expect.poll(() => historyIndex(page)).toBe(start + 1);
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${harness}$`));
    await expect(page.getByRole("heading", { name: "Primitives harness" })).toBeVisible();
    await expect.poll(() => historyIndex(page)).toBe(start);

    // A controlled sheet closes on Back too.
    await page.getByRole("button", { name: "Open offer" }).click();
    const offer = page.getByRole("dialog", { name: "Offer" });
    await expect(offer).toBeVisible();
    await page.goBack();
    await expect(offer).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${harness}$`));
    await expect.poll(() => historyIndex(page)).toBe(start);
  });

  test("closing a sheet any other way takes back the history entry it added", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto(harness);
    const start = await historyIndex(page);

    const closers: Array<[string, (sheet: ReturnType<Page["getByRole"]>) => Promise<void>]> = [
      ["Escape", () => page.keyboard.press("Escape")],
      ["the Done button", (sheet) => sheet.getByRole("button", { name: "Done" }).click()],
      ["the close button", (sheet) => sheet.getByRole("button", { name: "Close" }).click()],
      // The drawer sits at the bottom, so the top of the screen is overlay.
      ["an overlay click", () => page.mouse.click(phone.width / 2, 40)],
    ];
    for (const [how, close] of closers) {
      const sheet = await openFilters(page);
      await expect.poll(() => historyIndex(page), how).toBe(start + 1);
      await close(sheet);
      await expect(sheet, how).toBeHidden();
      await expect.poll(() => historyIndex(page), how).toBe(start);
      // Going back to drop the entry doesn't move focus off the trigger.
      await expect(page.getByRole("button", { name: "Open filters" }), how).toBeFocused();
    }

    // Closed from code, as a form does when it saves.
    await page.getByRole("button", { name: "Open offer" }).click();
    const offer = page.getByRole("dialog", { name: "Offer" });
    await expect(offer).toBeVisible();
    await expect.poll(() => historyIndex(page)).toBe(start + 1);
    await offer.getByRole("button", { name: "Save offer" }).click();
    await expect(offer).toBeHidden();
    await expect.poll(() => historyIndex(page)).toBe(start);
    await expect(page.getByRole("button", { name: "Open offer" })).toBeFocused();
  });

  test("a sheet stays open across the 768px breakpoint, both ways", async ({ page }) => {
    const desktop = { width: 1024, height: 800 };
    const filters = page.getByRole("dialog", { name: "Filters" });
    await page.setViewportSize(phone);
    await page.goto(harness);
    const start = await historyIndex(page);

    // Phone drawer to desktop dialog, then Back closes the dialog.
    await openFilters(page);
    await page.setViewportSize(desktop);
    await expect(filters).not.toHaveAttribute("data-vaul-drawer");
    await expect(filters).toBeVisible();
    await expect.poll(() => historyIndex(page)).toBe(start + 1);
    await page.goBack();
    await expect(filters).toBeHidden();
    await expect.poll(() => historyIndex(page)).toBe(start);

    // Desktop dialog to phone drawer, then Back closes the drawer.
    await openFilters(page);
    await page.setViewportSize(phone);
    await expect(filters).toHaveAttribute("data-vaul-drawer");
    await expect(filters).toBeVisible();
    await expect.poll(() => historyIndex(page)).toBe(start + 1);
    await page.goBack();
    await expect(filters).toBeHidden();
    await expect.poll(() => historyIndex(page)).toBe(start);
  });

  test("the phone drawer moves in about 200ms, and not at all under reduced motion", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto(harness);

    const sheet = await openFilters(page);
    const timing = (selector: string) =>
      page.locator(selector).evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.animationDuration, style.transitionDuration];
      });
    expect(await sheet.evaluate((element) => element.hasAttribute("data-vaul-drawer"))).toBe(true);
    expect(await timing("[data-vaul-drawer]")).toEqual(["0.2s", "0.2s"]);
    expect(await timing("[data-vaul-overlay]")).toEqual(["0.2s", "0.2s"]);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await openFilters(page);
    for (const duration of await timing("[data-vaul-drawer]")) {
      expect(Number.parseFloat(duration)).toBeLessThan(0.001);
    }
  });

  test("a pending button keeps focus and can't submit again", async ({ page }) => {
    await page.goto(harness);
    const save = page.getByRole("button", { name: "Save name" });
    await save.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Submitted 1 time", { exact: true })).toBeVisible();

    await expect(save).toHaveAttribute("aria-busy", "true");
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    // Enter in the field submits through the default button, which is pending.
    await page.getByLabel("Search name").press("Enter");
    await expect(page.getByText("Submitted 1 time", { exact: true })).toBeVisible();
  });
});
