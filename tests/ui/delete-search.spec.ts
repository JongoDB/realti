import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { dataRightsCopy as copy } from "../../lib/copy/data-rights";
import { seedDeleteSearch, fenceDeleteSearch, staleDeletionSession, seedCancelledDeletion, deletionMutations } from "./seed-delete-search";
import { seedSignInCode, type SessionCookie } from "./session";

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function axe(page: Page) {
  // Server Action refreshes can stream visible content before root metadata.
  await expect(page).toHaveTitle(/\S/);
  const modal = await page.getByRole("alertdialog").count();
  if (!modal) await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const builder = new AxeBuilder({ page });
  if (modal) builder.include('[role="alertdialog"]');
  expect((await builder.analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
const widths = [390, 1280];
test.describe("docs/specs/data-rights.md + search-management.md · RLT-140 Delete search", () => {
  test.skip(process.env.TRUST_DELETION_ENABLED !== "true", "Run enabled flow with TRUST_DELETION_ENABLED=true");
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });
  for (const width of widths) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`buyer schedules, members see only notice, buyer undoes at ${width}px ${colorScheme}`, async ({ page, context }, info) => {
        const household = await seedDeleteSearch();
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await signIn(context, household.cookies.buyer);
        await page.goto("/");
        const card = page.getByRole("article", { name: "Lake Norman search", exact: true });
        await card.getByRole("button", { name: "More actions for Lake Norman search" }).click();
        const link = page.getByRole("menuitem", { name: "Delete search", exact: true });
        await expect(link).toHaveAttribute("href", `/s/${household.searchId}/settings#delete-search`);
        await link.click();
        const section = page.getByRole("region", { name: "Delete search", exact: true });
        const trigger = section.getByRole("button", { name: "Delete search", exact: true });
        await expect(trigger).toBeVisible();
        await expect(section).toContainText(copy.body);
        await expect(page.getByText(/Download an export/)).toHaveCount(0);
        await axe(page);
        for (const dismissal of ["Cancel", "Escape"]) {
          await trigger.click();
          const dialog = page.getByRole("alertdialog");
          await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
          if (dismissal === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          else await page.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
        }
        await trigger.click();
        const dialog = page.getByRole("alertdialog");
        const field = dialog.getByLabel(copy.confirmation);
        await field.fill("incorrect name");
        await dialog.getByRole("button", { name: "Delete search", exact: true }).click();
        await expect(dialog.getByRole("alert")).toHaveText(copy.errors.confirmation_mismatch);
        await expect(field).toHaveValue("incorrect name");
        await expect(field).toBeFocused();
        await axe(page);
        await page.screenshot({ path: info.outputPath(`delete-dialog-${width}-${colorScheme}.png`), fullPage: true });
        await field.fill("  Lake Norman search  ");
        await dialog.getByRole("button", { name: "Delete search", exact: true }).click();
        await expect(page.getByRole("button", { name: "Undo deletion", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Lake Norman search", exact: true })).toBeVisible();
        await expect(page.getByText(/Erasure starts after/)).toBeVisible();
        await axe(page);
        await page.screenshot({ path: info.outputPath(`delete-status-${width}-${colorScheme}.png`), fullPage: true });
        for (const role of ["partner", "family", "realtor"] as const) {
          await signIn(context, household.cookies[role]);
          await page.goto(`/s/${household.searchId}/settings`);
          await expect(page.getByRole("heading", { name: copy.scheduledTitle, exact: true })).toBeVisible();
          await expect(page.getByText(/The buyer scheduled this search for deletion on/)).toBeVisible();
          await expect(page.getByText(/Lake Norman search|Dogwood|Bea|Erasure starts after/)).toHaveCount(0);
          await expect(page.getByRole("button", { name: /Undo deletion|Leave search|Delete search/ })).toHaveCount(0);
          await axe(page);
          await page.goto("/");
          const scheduled = page.getByRole("article", { name: copy.scheduledTitle, exact: true });
          await expect(scheduled).toBeVisible();
          await expect(scheduled.getByRole("button")).toHaveCount(0);
          await expect(scheduled.getByRole("img")).toHaveCount(0);
          await expect(scheduled).not.toContainText("Lake Norman search");
        }
        await signIn(context, household.outsider);
        await page.goto(`/s/${household.searchId}/settings`);
        await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
        await signIn(context, household.cookies.buyer);
        await page.goto("/");
        await page.getByRole("article", { name: "Lake Norman search", exact: true }).getByRole("button", { name: "More actions for Lake Norman search" }).click();
        await expect(page.getByRole("menuitem")).toHaveText(["Open"]);
        await page.getByRole("menuitem", { name: "Open", exact: true }).click();
        await page.getByRole("button", { name: "Undo deletion", exact: true }).click();
        await expect(page.getByRole("status").filter({ hasText: copy.cancelled })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Search settings", exact: true })).toBeVisible();
        await signIn(context, household.cookies.partner);
        await page.goto(`/s/${household.searchId}/settings`);
        await expect(page.getByRole("button", { name: "Leave search", exact: true })).toBeVisible();
      });
    }
  }
  for (const width of widths) {
    test(`RLT-156 cancelled mutation retry gets a fresh nonce at ${width}px`, async ({ page, context }) => {
      const household = await seedDeleteSearch();
      const mutationId = await seedCancelledDeletion(household.searchId);
      await page.setViewportSize({ width, height: 900 });
      await signIn(context, household.cookies.buyer);
      await page.goto(`/s/${household.searchId}/settings#delete-search`);
      const trigger = page.getByRole("region", { name: copy.deleteSearch, exact: true }).getByRole("button", { name: copy.deleteSearch, exact: true });
      await expect(trigger).toBeVisible();
      // Control only the dialog's initial nonce; the real Server Action and database
      // handle both submissions. Later UUID calls use the browser implementation.
      await page.evaluate(previousMutationId => {
        const original = crypto.randomUUID.bind(crypto);
        crypto.randomUUID = () => {
          crypto.randomUUID = original;
          return previousMutationId as `${string}-${string}-${string}-${string}-${string}`;
        };
      }, mutationId);
      await trigger.click();
      const dialog = page.getByRole("alertdialog");
      const field = dialog.getByLabel(copy.confirmation);
      const confirm = dialog.getByRole("button", { name: copy.deleteSearch, exact: true });
      await field.fill("incorrect name");
      await confirm.click();
      await expect(dialog.getByRole("alert")).toHaveText(copy.errors.confirmation_mismatch);
      await expect(field).toHaveValue("incorrect name");
      await expect(field).toBeFocused();
      // A validation error must preserve the nonce: correcting the name must still
      // encounter the cancelled receipt instead of creating a deletion immediately.
      await field.fill("Lake Norman search");
      await confirm.click();
      await expect(dialog.getByRole("alert")).toHaveText(copy.errors.undone);
      await expect(field).toHaveValue("Lake Norman search");
      await expect(field).toBeFocused();
      await expect(confirm).toBeEnabled();
      expect(await deletionMutations(household.searchId)).toEqual([{ mutationId, state: "cancelled" }]);
      await axe(page);
      // Only this second explicit Delete schedules a new operation.
      await confirm.click();
      await expect(page.getByRole("button", { name: copy.undo, exact: true })).toBeVisible();
      const requests = await deletionMutations(household.searchId);
      expect(requests).toHaveLength(2);
      expect(requests[0]).toEqual({ mutationId, state: "cancelled" });
      expect(requests[1].state).toBe("pending");
      expect(requests[1].mutationId).not.toBe(mutationId);
      await axe(page);
    });
  }
  test("old session confirms with the existing email code workflow before deletion", async ({ page, context }, info) => {
    const household = await seedDeleteSearch();
    await page.setViewportSize({ width: 320, height: 900 });
    await staleDeletionSession(household.users.buyer);
    await signIn(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}/settings#delete-search`);
    await expect(page.getByRole("button", { name: "Delete search", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: copy.sendCode, exact: true }).click();
    await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
    await axe(page);
    await seedSignInCode("buyer@example.com", "482913");
    await page.getByLabel("Code", { exact: true }).fill("482913");
    await expect(page.getByRole("button", { name: "Delete search", exact: true })).toBeVisible();
    await axe(page);
    await page.setViewportSize({ width: 640, height: 1000 });
    await page.evaluate(() => { document.body.style.zoom = "2"; });
    await page.getByRole("button", { name: "Delete search", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    expect(await page.getByRole("alertdialog").evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight; })).toBe(true);
    await axe(page);
    await page.screenshot({ path: info.outputPath("delete-confirm-200-percent.png"), fullPage: true });
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "Delete search", exact: true })).toBeFocused();
  });
  for (const state of ["pending", "erasing", "cleanup_pending"] as const) {
    test(`past the deadline ${state} has no Undo and does not claim completion`, async ({ page, context }) => {
      const household = await seedDeleteSearch();
      await fenceDeleteSearch(household.searchId, household.users.buyer, { expired: true, state, delayed: true });
      await signIn(context, household.cookies.buyer);
      await page.goto(`/s/${household.searchId}`);
      await expect(page.getByText(copy.delayed, { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: copy.undo, exact: true })).toHaveCount(0);
      await expect(page.getByText(/Deletion complete|All data permanently erased/)).toHaveCount(0);
      if (state === "cleanup_pending") await expect(page.getByText(copy.cleanupPending, { exact: true })).toBeVisible();
      await axe(page);
    });
  }
  test("nonbuyers cannot delete and account deletion remains absent", async ({ page, context }) => {
    const household = await seedDeleteSearch();
    for (const role of ["partner", "family", "realtor"] as const) {
      await signIn(context, household.cookies[role]);
      await page.goto(`/s/${household.searchId}/settings`);
      await expect(page.getByRole("button", { name: "Leave search", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Delete search", exact: true })).toHaveCount(0);
    }
    await signIn(context, household.cookies.buyer);
    await page.goto("/account");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/Delete my account|security notice|Download an export/)).toHaveCount(0);
  });
});


test.describe("docs/specs/data-rights.md · flag off recovery", () => {
  test.skip(process.env.TRUST_DELETION_ENABLED === "true", "Run with TRUST_DELETION_ENABLED=false or unset");
  test("flag off hides entry points and keeps existing fences and Undo", async ({ page, context }) => {
    const household = await seedDeleteSearch();
    await signIn(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}/settings`);
    await expect(page.getByRole("heading", { name: "Search settings", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: copy.deleteSearch, exact: true })).toHaveCount(0);
    await page.goto("/");
    await page.getByRole("article", { name: "Lake Norman search", exact: true }).getByRole("button").click();
    await expect(page.getByRole("menuitem", { name: copy.deleteSearch, exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await fenceDeleteSearch(household.searchId, household.users.buyer);
    await page.goto(`/s/${household.searchId}/settings`);
    await expect(page.getByRole("button", { name: copy.undo, exact: true })).toBeVisible();
    await axe(page);
    await page.getByRole("button", { name: copy.undo, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: copy.cancelled })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Search settings", exact: true })).toBeVisible();
  });
});
