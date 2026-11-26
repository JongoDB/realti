import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedMockupList, serveListImages, signInAs } from "./seed-list";
import { seedInvites, seedSwitcher } from "./seed-rest";
import { seedLeaveDeal, seedLeaveSearch } from "./seed-leave";

async function hold(page: Page, target: Locator, move = 0) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("No hold target");
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    if (move) await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: box.x + box.width / 2 + move, y: box.y + box.height / 2 }],
    });
    await page.waitForTimeout(600);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}

async function expectTileInteractive(page: Page, link: Locator) {
  await expect.poll(() => page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);
  const href = await link.getAttribute("href");
  if (!href) throw new Error("No tile link destination");
  const destination = new URL(href, page.url()).href;
  await link.click();
  await expect(page).toHaveURL(destination);
  await page.goBack();
  await expect(link).toBeVisible();
}

test.describe("docs/specs/search-management.md", () => {
  test.use({ hasTouch: true });

  for (const width of [390, 1280]) {
  test.describe(`${width}px`, () => {
  test.use({ viewport: { width, height: 844 } });

  test("Press and hold, right-click and More open the same home-card menu, and family sees no Remove home.", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    for (const role of ["buyer", "family"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}`);
      const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
      const more = card.getByRole("button", { name: "More actions for 2210 Brantley Rd" });
      const expected = ["Open home", "Open in new tab", ...(role === "buyer" ? ["View Plan for this home"] : []), "Open on Zillow", "Copy address", ...(role === "buyer" ? ["Edit facts", "Select", "Remove home"] : [])];

      await hold(page, card.getByText("$439,900", { exact: true }));
      await page.getByRole("menu").evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
      await expect(page.getByRole("menu")).toHaveAttribute("data-state", "open");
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

  test("home menus follow every role and offer history; keyboard and confirmation return focus", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}`);
      const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
      const more = card.getByRole("button", { name: "More actions for 2210 Brantley Rd" });
      await expect(more).toBeVisible();
      expect((await more.boundingBox())?.height).toBe(44);
      expect((await more.boundingBox())?.width).toBe(44);
      expect(await more.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
      await more.focus();
      await page.keyboard.press("Enter");
      const household = role === "buyer" || role === "partner";
      await expect(page.getByRole("menuitem")).toHaveText([
        "Open home", "Open in new tab", ...(role === "family" ? [] : ["View Plan for this home"]), "Open on Zillow", "Copy address",
        ...(household ? ["Edit facts", "Select", "Remove home"] : []),
      ]);
      await expect(page.getByRole("menuitem", { name: "Open in new tab", exact: true })).toHaveAttribute("target", "_blank");
      await expect(page.getByRole("menuitem", { name: "Open in new tab", exact: true })).toHaveAttribute("href", `/s/${seeded.searchId}/homes/${seeded.homes.brantley}`);
      if (household) {
        await expect(page.getByRole("menuitem", { name: "Edit facts", exact: true })).toHaveAttribute("href", `/s/${seeded.searchId}/homes/${seeded.homes.brantley}/edit`);
        await page.keyboard.press("End");
        await expect(page.getByRole("menuitem", { name: "Remove home", exact: true })).toBeFocused();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("alertdialog", { name: "Remove 2210 Brantley Rd?" });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(more).toBeFocused();
      } else {
        await page.keyboard.press("Escape");
      }
      await page.getByRole("article", { name: "118 Dogwood Hollow Rd", exact: true }).getByRole("button", { name: /^More actions/ }).click();
      await expect(page.getByRole("menuitem", { name: "Remove home", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  });

  for (const role of ["buyer", "partner"] as const) {
    test(`${role} selects from a tile menu, then right-click and CDP hold cannot open it`, async ({ page, context }) => {
      const seeded = await seedMockupList();
      await serveListImages(page);
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}`);
      const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
      const more = card.getByRole("button", { name: /^More actions/ });
      // More follows the photo controls in the keyboard order.
      await card.locator('[data-slot="photo-strip"]').focus();
      await page.keyboard.press("Tab");
      await expect(more).toBeFocused();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Select", exact: true }).focus();
      await page.keyboard.press("Enter");
      const checkbox = card.getByRole("checkbox", { name: "Select 2210 Brantley Rd", exact: true });
      await expect(checkbox).toBeChecked();
      await expect(checkbox).toBeFocused();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(more).toHaveCount(0);
      await card.click({ button: "right" });
      await expect(page.getByRole("menu")).toHaveCount(0);
      await hold(page, card.getByText("$439,900", { exact: true }));
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`/s/${seeded.searchId}$`));
      await page.locator('[data-slot="home-select-bar"]').getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(more).toBeVisible();
      await more.click();
      await expect(page.getByRole("menuitem", { name: "Select", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
    });
  }

  test("hold release keeps keyboard focus and Escape returns to More before switching tiles", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}`);
    const first = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
    const firstMore = first.getByRole("button", { name: /^More actions/ });
    await hold(page, first.getByText("$439,900", { exact: true }));
    await page.getByRole("menu").evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
    await page.keyboard.press("Home");
    await expect(page.getByRole("menuitem", { name: "Open home", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Open in new tab", exact: true })).toBeFocused();
    const closingId = await page.getByRole("menu").getAttribute("id");

    const nextMore = page.getByRole("article", { name: "118 Dogwood Hollow Rd", exact: true }).getByRole("button", { name: /^More actions/ });
    await page.keyboard.press("Escape");
    await expect(page.locator(`[id="${closingId}"]`)).toHaveCount(0);
    await expect(firstMore).toBeFocused();
    const nextTriggerId = await nextMore.getAttribute("id");
    await nextMore.click();
    await expect(page.getByRole("menu")).toHaveAttribute("aria-labelledby", nextTriggerId!);
    await expect(page.getByRole("menu")).toHaveAttribute("data-state", "open");
    await page.keyboard.press("Escape");
    await expect(nextMore).toBeFocused();
  });

  test("closing by Escape, an item or a cancelled confirmation removes inert and restores the tile link", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}`);
    const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
    const more = card.getByRole("button", { name: /^More actions/ });
    const link = card.locator('[data-slot="card-link"]');
    for (const close of ["Escape", "Copy address", "Remove home"] as const) {
      await more.click();
      await expect(page.getByRole("menu")).toBeVisible();
      if (close === "Escape") {
        await page.keyboard.press("Escape");
      } else {
        await page.getByRole("menuitem", { name: close, exact: true }).click();
        if (close === "Remove home") {
          const dialog = page.getByRole("alertdialog", { name: "Remove 2210 Brantley Rd?" });
          await expect(dialog).toBeVisible();
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await expect(dialog).toHaveCount(0);
        }
      }
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expectTileInteractive(page, link);
    }
  });

  test("Tapping outside an open menu closes it and doesn't navigate or vote", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}`);
    const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
    const more = card.getByRole("button", { name: /^More actions/ });
    const link = card.locator('[data-slot="card-link"]');
    const outside = async (target: Locator) => {
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (!box) throw new Error("No outside target");
      await more.click();
      await expect(page.getByRole("menu")).toBeVisible();
      // The menu is anchored at the right. This point hits the tile at its left.
      const point = { x: box.x + 8, y: box.y + box.height / 2 };
      if (width === 390) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`/s/${seeded.searchId}$`));
      await expectTileInteractive(page, link);
    };
    await outside(link);
    if (width === 390) {
      const yes = card.getByRole("button", { name: "Yes", exact: true });
      await outside(yes);
      await expect(yes).toHaveAttribute("aria-pressed", "false");
    } else {
      await expect(card.getByText("Your turn", { exact: true })).toBeVisible();
    }
  });

  test("Shift+right-click falls through, moving cancels a real hold, and release cannot pick an item", async ({ page, context }) => {
    const seeded = await seedMockupList();
    await serveListImages(page);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}`);
    const card = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
    const price = card.getByText("$439,900", { exact: true });
    await card.evaluate((element) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, shiftKey: true });
      element.dispatchEvent(event);
      element.setAttribute("data-browser-context", String(!event.defaultPrevented));
    });
    await expect(card).toHaveAttribute("data-browser-context", "true");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await hold(page, price, 20);
    await expect(page.getByRole("menu")).toHaveCount(0);
    const remove = page.getByRole("menuitem", { name: "Remove home", exact: true });
    await card.getByRole("button", { name: /^More actions/ }).click();
    await remove.dispatchEvent("pointerup", { pointerType: "touch", pointerId: 1, bubbles: true });
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("menu")).toHaveAttribute("data-state", "open");
    await page.keyboard.press("Escape");
    await hold(page, price);
    // Radix normally selects a row on pointerup without a preceding pointerdown.
    await remove.dispatchEvent("pointerup", { pointerType: "touch", pointerId: 1, bubbles: true });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/s/${seeded.searchId}$`));
    // A fresh press deliberately chooses the action.
    await remove.click();
    await expect(page.getByRole("alertdialog", { name: "Remove 2210 Brantley Rd?" })).toBeVisible();
  });

  test("search tiles use one stretched title link and the menu for each role", async ({ page, context }) => {
    const seeded = await seedSwitcher();
    await serveListImages(page);
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto("/");
      const card = page.getByRole("article", { name: "Lake Norman search", exact: true });
      await expect(card.getByRole("link")).toHaveCount(1);
      await expect(card.getByRole("button", { name: "More actions for Lake Norman search" })).toBeVisible();
      await card.getByRole("button", { name: "More actions for Lake Norman search" }).focus();
      await page.keyboard.press("Tab");
      await expect(card.getByRole("link")).toBeFocused();
      await hold(page, card.getByRole("heading", { name: "Lake Norman search" }));
      await expect(page.getByRole("menuitem")).toHaveText([
        "Open", "Open in new tab", ...(role === "buyer" ? ["Rename", "Invite people"] : ["Leave search"]),
      ]);
      if (role === "buyer") {
        await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toHaveAttribute("href", `/s/${seeded.searchId}/settings`);
        await page.getByRole("menuitem", { name: "Invite people", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Invite someone" })).toBeVisible();
        await expect(page.getByRole("radio", { name: "Partner", exact: true })).toHaveAttribute("aria-checked", "true");
      } else {
        await page.keyboard.press("Escape");
        await expect(card.getByRole("button", { name: "More actions for Lake Norman search" })).toBeFocused();
        await card.click({ button: "right" });
        await expect(page.getByRole("menuitem")).toHaveText(["Open", "Open in new tab", "Leave search"]);
        await page.keyboard.press("Escape");
      }
    }
  });

  test("search-card Leave shares the settings confirmation and leaves only non-buyers", async ({ page, context }) => {
    const seeded = await seedLeaveSearch();
    seedLeaveDeal(seeded);
    await serveListImages(page);
    const body = "You'll lose access to this search now. Your votes, comments and the homes you added stay. Bea can invite you again.";
    const warning = "You're on this home's deal. Leaving removes you from it and unassigns your open steps.";
    for (const role of ["partner", "family", "realtor"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto("/");
      const card = page.getByRole("article", { name: "Lake Norman search", exact: true });
      const more = card.getByRole("button", { name: "More actions for Lake Norman search" });
      const dialog = page.getByRole("alertdialog", { name: "Leave Lake Norman search?", exact: true });
      for (const dismissal of ["Cancel", "Escape"] as const) {
        await more.click();
        await expect(page.getByRole("menuitem", { name: "Leave search", exact: true })).toBeVisible();
        await page.getByRole("menuitem", { name: "Leave search", exact: true }).click();
        await expect(dialog).toBeVisible();
        await dialog.evaluate(element => Promise.allSettled(element.getAnimations({ subtree: true }).map(animation => animation.finished)));
        await expect(dialog).toHaveAccessibleDescription(body + (role === "realtor" ? ` ${warning}` : ""));
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
        const axe = await new AxeBuilder({ page }).include('[role="alertdialog"]').analyze();
        expect(axe.violations).toEqual([]);
        if (dismissal === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        else await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(more).toBeFocused();
        await expectTileInteractive(page, card.getByRole("link"));
      }
      await more.click();
      await expect(page.getByRole("menuitem", { name: "Leave search", exact: true })).toBeVisible();
      await page.getByRole("menuitem", { name: "Leave search", exact: true }).click();
      await dialog.getByRole("button", { name: "Leave search", exact: true }).click();
      await expect(page).toHaveURL(/\/\?left=1$/);
      await expect(page.getByText("You left the search.", { exact: true })).toBeVisible();
      await expect(page.getByRole("article", { name: "Lake Norman search", exact: true })).toHaveCount(0);
      await page.goto(`/s/${seeded.searchId}/settings`);
      await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    }
  });

  test("People rows share their existing actions and deny every non-owner", async ({ page, context }) => {
    const seeded = await seedInvites();
    await serveListImages(page);
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}/members`);
      const member = page.getByRole("listitem").filter({ hasText: "partner@example.com" });
      const invite = page.getByRole("listitem").filter({ hasText: "sam@example.com" });
      await hold(page, member.locator("p").first());
      if (role === "buyer") {
        await expect(page.getByRole("menuitem")).toHaveText(["Remove from search"]);
        await page.keyboard.press("Escape");
        await member.click({ button: "right" });
        await page.getByRole("menuitem", { name: "Remove from search" }).click();
        const dialog = page.getByRole("alertdialog", { name: "Remove Pat?" });
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(member.getByRole("button", { name: "More for Pat" })).toBeFocused();
        await hold(page, invite.getByText("sam@example.com", { exact: true }));
        await expect(page.getByRole("menuitem")).toHaveText(["Resend invite", "Cancel invite"]);
        await page.keyboard.press("Escape");
        await invite.click({ button: "right" });
        await expect(page.getByRole("menuitem")).toHaveText(["Resend invite", "Cancel invite"]);
        await page.keyboard.press("Escape");
        await invite.getByRole("button", { name: "More for sam@example.com" }).click();
        await page.getByRole("menuitem", { name: "Cancel invite" }).click();
        await page.keyboard.press("Escape");
        await expect(invite.getByRole("button", { name: "More for sam@example.com" })).toBeFocused();
      } else {
        await expect(page.getByRole("menu")).toHaveCount(0);
        await member.click({ button: "right" });
        await expect(page.getByRole("menu")).toHaveCount(0);
        await hold(page, invite.getByText("sam@example.com", { exact: true }));
        await invite.click({ button: "right" });
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      }
    }
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`menus pass axe and visual evidence in ${colorScheme} system appearance`, async ({ page, context }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await serveListImages(page);
      const screenshot = async (name: string, menuOpen: boolean | "dialog" = true) => {
        if (menuOpen === "dialog") {
          await expect(page.getByRole("alertdialog")).toBeVisible();
          await page.getByRole("alertdialog").evaluate(element => Promise.allSettled(element.getAnimations({ subtree: true }).map(animation => animation.finished)));
        } else if (menuOpen) await expect(page.getByRole("menu")).toBeVisible();
        else await expect(page.getByRole("menu")).toHaveCount(0);
        const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]);
        if (menuOpen === "dialog") axe.include('[role="alertdialog"]');
        const results = await axe.analyze();
        expect(results.violations).toEqual([]);
        if (process.env.E2E_TILE_SCREENSHOTS) {
          await page.screenshot({ path: `${process.env.E2E_TILE_SCREENSHOTS}/${name}-${width}-${colorScheme}.png` });
        }
      };
      const seeded = await seedSwitcher();
      await signInAs(context, seeded.cookies.buyer);
      await page.goto("/");
      const searchCard = page.getByRole("article", { name: "Lake Norman search", exact: true });
      const searchLink = searchCard.getByRole("link");
      await searchLink.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(searchLink).toBeFocused();
      await expect(searchCard).toHaveCSS("outline-width", "2px");
      await screenshot("search-focus", false);
      await page.getByRole("button", { name: "More actions for Lake Norman search" }).click();
      await screenshot("search-menu");
      await page.keyboard.press("Escape");
      await page.goto(`/s/${seeded.searchId}`);
      const homeCard = page.getByRole("article", { name: "2210 Brantley Rd", exact: true });
      const homeLink = homeCard.locator('[data-slot="card-link"]');
      await homeLink.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(homeLink).toBeFocused();
      await expect(homeCard).toHaveCSS("outline-width", "2px");
      await screenshot("home-focus", false);
      await page.getByRole("button", { name: "More actions for 2210 Brantley Rd" }).click();
      await screenshot("home-menu");
      await page.keyboard.press("Escape");
      const invited = await seedInvites();
      await signInAs(context, invited.cookies.buyer);
      await page.goto(`/s/${invited.searchId}/members`);
      await page.getByRole("button", { name: "More for Pat" }).click();
      await screenshot("member-menu");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "More for sam@example.com" }).click();
      await screenshot("invite-menu");
      await page.keyboard.press("Escape");
      const leaving = await seedLeaveSearch();
      seedLeaveDeal(leaving);
      await signInAs(context, leaving.cookies.realtor);
      await page.goto("/");
      await page.getByRole("button", { name: "More actions for Lake Norman search" }).click();
      await screenshot("search-leave-menu");
      await page.getByRole("menuitem", { name: "Leave search", exact: true }).click();
      await screenshot("search-leave-confirm", "dialog");
    });
  }
  });
  }
});
