import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createSearch } from "../../lib/searches/create-search";
import { planCopy as copy } from "../../lib/copy/plan";
import { appOrigin } from "./env.mjs";
import { planSnapshot, seedPlanPreview } from "./seed-plan";
import { addUser, cookieFor } from "./seed-rest";
import { resetTables, type SessionCookie } from "./session";

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function saved(page: Page) {
  await expect.soft(page.getByRole("status").filter({ hasText: copy.planSaved })).toBeVisible();
  await expect.soft(page.locator("#plan-heading")).toBeFocused();
}

test.describe("docs/specs/plan.md — announce Plan saves and retain keyboard focus", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });
  test("Enter on Build announces the save after the Build control disappears", async ({ page, context }, info) => {
    await resetTables();
    const buyer = await addUser("Bea", "plan-controls-buyer@example.com");
    const created = await createSearch(buyer, "New Plan controls household");
    if (!created.ok) throw new Error(created.code);
    await signIn(context, await cookieFor(buyer));
    await page.goto(`/s/${created.searchId}/plan`);
    const build = page.getByRole("button", { name: copy.buildPlan, exact: true });
    await build.focus(); await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: copy.refreshPlan, exact: true })).toBeVisible();
    await expect(build).toHaveCount(0);
    await saved(page);
    await page.screenshot({ path: info.outputPath("plan-built-focus.png"), fullPage: false });
  });
  test("Enter on Use this home announces the save after changing out of preview", async ({ page, context }, info) => {
    const f = await seedPlanPreview();
    await signIn(context, f.cookie);
    await page.goto(`/s/${f.searchId}/plan?homeId=${f.other.id}`);
    const useHome = page.getByRole("button", { name: copy.useHome, exact: true });
    await useHome.focus(); await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${appOrigin}/s/${f.searchId}/plan`);
    await expect(page.getByText(copy.previewFor(f.other.addressLine!), { exact: true })).toHaveCount(0);
    await saved(page);
    await page.screenshot({ path: info.outputPath("plan-home-used-focus.png"), fullPage: false });
  });
  test("Enter on Refresh announces each successful save and moves focus to the Plan heading", async ({ page, context }, info) => {
    const f = await seedPlanPreview();
    await signIn(context, f.cookie);
    await page.goto(`/s/${f.searchId}/plan`);
    const refresh = page.getByRole("button", { name: copy.refreshPlan, exact: true });
    const before = await planSnapshot(f.searchId);
    let requests = 0;
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === `/s/${f.searchId}/plan`) requests++; });
    for (const iteration of [1, 2]) {
      await expect(refresh).not.toHaveAttribute("aria-busy", "true");
      await refresh.focus(); await page.keyboard.press("Enter");
      await saved(page);
      await expect(refresh).not.toHaveAttribute("aria-busy", "true");
      await expect(page.locator("#plan-heading")).toBeFocused();
      await expect(page.getByRole("status").filter({ hasText: copy.planSaved })).toHaveCount(1);
      await page.screenshot({ path: info.outputPath(`plan-refreshed-${iteration}-focus.png`), fullPage: false });
    }
    expect(requests).toBe(2);
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });
});
