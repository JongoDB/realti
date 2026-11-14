import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedMockupList, serveListImages, signInAs } from "./seed-list";

async function hold(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("No hold target");
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await page.waitForTimeout(600);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}

test.describe("docs/specs/search-management.md", () => {
  test.use({ hasTouch: true });

  test("Press and hold, right-click and More open the same home-card menu, and family sees no Remove home.", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    for (const role of ["buyer", "family"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}`);
      const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
      const more = card.getByRole("button", { name: "More actions for 2210 Brantley Rd" });
      const expected = ["Open home", "Open in new tab", "Open on Zillow", "Copy address", ...(role === "buyer" ? ["Edit facts", "Remove home"] : [])];

      await hold(page, card.getByText("$439,900", { exact: true }));
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menuitem")).toHaveText(expected);
      await expect(page).toHaveURL(new RegExp(`/s/${seeded.searchId}$`));
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();

      await card.click({ button: "right" });
      await expect(page.getByRole("menuitem")).toHaveText(expected);
      await page.keyboard.press("Escape");

      await more.click();
      await expect(page.getByRole("menuitem")).toHaveText(expected);
      await page.keyboard.press("Escape");
    }
  });
});
