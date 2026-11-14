import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { revokeLeaveMembership, seedLeaveAccessCases, seedLeaveDeal, seedLeaveSearch } from "./seed-leave";
import type { SessionCookie } from "./session";

const body = "You'll lose access to this search now. Your votes, comments and the homes you added stay. Bea can invite you again.";
const warning = "You're on this home's deal. Leaving removes you from it and unassigns your open steps.";
const viewports = [{ width: 390, height: 844 }, { width: 1280, height: 800 }] as const;

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

async function accessibleScreen(page: Page) {
  const builder = new AxeBuilder({ page });
  // Next can stream the frame before the settings content. Audit the rendered
  // screen after its heading is ready, or the open modal hides it intentionally.
  if (await page.getByRole("alertdialog").count() > 0) {
    builder.include('[role="alertdialog"]');
  } else {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  expect((await builder.analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

function leaveSection(page: Page) {
  return page.getByRole("region", { name: "Leave this search", exact: true });
}

function confirmation(page: Page) {
  return page.getByRole("alertdialog", { name: "Leave Lake Norman search?", exact: true });
}

async function expectLeft(page: Page, searchId: string) {
  await expect(page).toHaveURL(`${appOrigin}/?left=1`);
  await expect(page.getByRole("status").filter({ hasText: /^You left the search\.$/ })).toBeVisible();
  await expect(page.getByText("Something went wrong. Try again.", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { leaveErrors: string[] }).leaveErrors)).toEqual([]);
  await expect(page.getByRole("link", { name: /Lake Norman search/ })).toHaveCount(0);
  await accessibleScreen(page);
  await page.goto(`/s/${searchId}/settings`);
  await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
  await expect(leaveSection(page)).toHaveCount(0);
  await accessibleScreen(page);
}

// Flow: Search settings -> Leave this search -> ConfirmDialog -> /?left=1.
// The requested repository Playwright harness owns local PGlite, the assigned
// ports, and full-suite proof; use it for reproducible browser evidence.
test.describe("docs/specs/search-management.md — Leave search (RLT-139)", () => {
  test.beforeEach(async ({ page }) => {
    // Keep transient feedback in the proof even if navigation unmounts a toast.
    await page.addInitScript(() => {
      const errors: string[] = [];
      (window as unknown as { leaveErrors: string[] }).leaveErrors = errors;
      new MutationObserver(mutations => {
        const toasts = new Set(document.querySelectorAll('[data-sonner-toast]'));
        for (const mutation of mutations) {
          // Added nodes retain evidence even when a toast was already detached.
          for (const node of [mutation.target, ...mutation.addedNodes]) {
            const element = node instanceof Element ? node : node.parentElement;
            if (!element) continue;
            const containingToast = element.closest('[data-sonner-toast]');
            if (containingToast) toasts.add(containingToast);
            for (const toast of element.querySelectorAll('[data-sonner-toast]')) toasts.add(toast);
          }
        }
        for (const toast of toasts) {
          const message = toast.textContent ?? "";
          if (toast.getAttribute("data-type") !== "error" && !message.includes("Something went wrong. Try again.")) continue;
          if (!errors.includes(message)) errors.push(message);
        }
      }).observe(document, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ["data-type", "data-sonner-toast"],
      });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", async route => {
      const url = route.request().url();
      const picture = housePicture(url);
      if (picture) return route.fulfill({ contentType: "image/jpeg", body: await picture });
      return ["localhost", "127.0.0.1"].includes(new URL(url).hostname) ? route.continue() : route.abort();
    });
  });

  for (const viewport of viewports) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`agent with a Deal leaves at ${viewport.width}px in ${colorScheme}`, async ({ page, context }, testInfo) => {
        const household = await seedLeaveSearch();
        seedLeaveDeal(household);
        await page.setViewportSize(viewport);
        // Respect DESIGN.md and the actual product tokens. This exercises the OS
        // preference; do not inject an invented dark palette into the evidence.
        await page.emulateMedia({ colorScheme });
        await signInAs(context, household.cookies.realtor);
        await page.goto(`/s/${household.searchId}/settings`);
        await expect(page.getByRole("heading", { level: 1, name: "Search settings" })).toBeVisible();
        const trigger = leaveSection(page).getByRole("button", { name: "Leave search", exact: true });
        await expect(trigger).toBeVisible();
        expect((await trigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await accessibleScreen(page);
        await page.screenshot({ path: testInfo.outputPath(`settings-leave-${viewport.width}-${colorScheme}.png`), fullPage: true, animations: "disabled" });

        await trigger.click();
        const dialog = confirmation(page);
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAccessibleDescription(`${body} ${warning}`);
        await expect(dialog.getByText(warning, { exact: true })).toBeVisible();
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await accessibleScreen(page);
        await page.screenshot({ path: testInfo.outputPath(`confirm-leave-${viewport.width}-${colorScheme}.png`), fullPage: true, animations: "disabled" });
        await dialog.getByRole("button", { name: "Leave search", exact: true }).click();
        await expectLeft(page, household.searchId);
      });
    }

    test(`Cancel and Escape preserve access and return focus at ${viewport.width}px`, async ({ page, context }) => {
      const household = await seedLeaveSearch();
      await page.setViewportSize(viewport);
      await signInAs(context, household.cookies.family);
      const settings = `/s/${household.searchId}/settings`;
      await page.goto(settings);
      const trigger = leaveSection(page).getByRole("button", { name: "Leave search", exact: true });
      await accessibleScreen(page);
      for (const dismissal of ["Cancel", "Escape"] as const) {
        await trigger.focus();
        await page.keyboard.press("Enter");
        const dialog = confirmation(page);
        await expect(dialog).toHaveAccessibleDescription(body);
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await accessibleScreen(page);
        // Keyboard focus stays in the dialog until it is explicitly dismissed.
        for (let index = 0; index < 4; index++) {
          await page.keyboard.press("Tab");
          expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
        }
        if (dismissal === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        else await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await expect(page).toHaveURL(`${appOrigin}${settings}`);
        await accessibleScreen(page);
        // A fresh request proves dismissal did not call the Leave action.
        await page.reload();
        await expect(trigger).toBeVisible();
      }
    });
  }

  for (const role of ["partner", "family", "realtor"] as const) {
    test(`${role} without a Deal leaves without a Deal warning`, async ({ page, context }) => {
      const household = await seedLeaveSearch();
      await signInAs(context, household.cookies[role]);
      await page.goto(`/s/${household.searchId}/settings`);
      await accessibleScreen(page);
      await leaveSection(page).getByRole("button", { name: "Leave search", exact: true }).click();
      const dialog = confirmation(page);
      await expect(dialog).toHaveAccessibleDescription(body);
      await expect(dialog.getByText(warning, { exact: true })).toHaveCount(0);
      await accessibleScreen(page);
      await dialog.getByRole("button", { name: "Leave search", exact: true }).click();
      await expectLeft(page, household.searchId);
    });
  }

  test("buyer has Search settings without Leave", async ({ page, context }) => {
    const household = await seedLeaveSearch();
    await signInAs(context, household.cookies.buyer);
    await page.goto(`/s/${household.searchId}/settings`);
    await expect(page.getByRole("heading", { level: 1, name: "Search settings" })).toBeVisible();
    await expect(leaveSection(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Leave search", exact: true })).toHaveCount(0);
    await accessibleScreen(page);
  });

  test("double clicking through a successful redirect leaves once without an alert", async ({ page, context }) => {
    const household = await seedLeaveSearch();
    await signInAs(context, household.cookies.family);
    await page.goto(`/s/${household.searchId}/settings`);
    await leaveSection(page).getByRole("button", { name: "Leave search", exact: true }).click();
    const dialog = confirmation(page);
    const confirm = dialog.getByRole("button", { name: "Leave search", exact: true });
    let actionRequests = 0;
    page.on("request", request => {
      if (request.method() === "POST" && request.headers()["next-action"]) actionRequests++;
    });
    let releaseModules!: () => void;
    const modules = new Promise<void>(resolve => { releaseModules = resolve; });
    await page.route("**/_next/static/chunks/**", async route => {
      if (route.request().resourceType() === "script") await modules;
      await route.continue();
    });
    try {
      const response = page.waitForResponse(response => response.request().method() === "POST" && !!response.request().headers()["next-action"]);
      await confirm.click();
      await response;
      // Flush event/state updates while the destination is still awaiting its modules.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(confirm).toHaveAttribute("aria-busy", "true");
      await confirm.dblclick({ force: true });
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      expect(actionRequests).toBe(1);
    } finally { releaseModules(); }
    await expectLeft(page, household.searchId);
  });

  test("membership revoked while confirming keeps the denial visible without claiming success", async ({ page, context }) => {
    const household = await seedLeaveSearch();
    await signInAs(context, household.cookies.family);
    const settings = `/s/${household.searchId}/settings`;
    await page.goto(settings);
    await accessibleScreen(page);
    await leaveSection(page).getByRole("button", { name: "Leave search", exact: true }).click();
    const dialog = confirmation(page);
    await expect(dialog).toHaveAccessibleDescription(body);
    await revokeLeaveMembership(household, "family");
    const confirm = dialog.getByRole("button", { name: "Leave search", exact: true });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toHaveText("That isn't available anymore. It may have been removed.");
    await expect(dialog).toBeVisible();
    await expect(confirm).toBeEnabled();
    await expect(page).toHaveURL(`${appOrigin}${settings}`);
    await expect(page.getByText("You left the search.", { exact: true })).toHaveCount(0);
    await accessibleScreen(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(leaveSection(page).getByRole("button", { name: "Leave search", exact: true })).toBeFocused();
  });

  for (const denied of ["stranger", "removed", "dealOnly"] as const) {
    test(`${denied} has no Search settings access or Leave control`, async ({ page, context }) => {
      const household = await seedLeaveAccessCases();
      await signInAs(context, household.deniedCookies[denied]);
      await page.goto(`/s/${household.searchId}/settings`);
      await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
      await expect(leaveSection(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Leave search", exact: true })).toHaveCount(0);
      await accessibleScreen(page);
    });
  }
});
