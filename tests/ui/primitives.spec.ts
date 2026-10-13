import { expect, test } from "@playwright/test";

// app/%5F_e2e/primitives: a test-only page, served only when the dev server runs with E2E=1.
const harness = "/__e2e/primitives";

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
});
