import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedNoOffers, seedOffersMockup, type RichHousehold } from "./seed-rest";
import type { SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

// Records and aborts any request that leaves the app's host (the seeded listing images).
async function blockOffHost(page: Page) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") return route.abort();
    return route.continue();
  });
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

async function settled(page: Page, selector: string) {
  await page.locator(selector).first().evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}

async function blockingViolations(page: Page, include?: string) {
  const builder = new AxeBuilder({ page });
  if (include) builder.include(include);
  const results = await builder.analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

function card(page: Page, street: string): Locator {
  return page.getByRole("article").filter({ has: page.getByRole("link", { name: street, exact: true }) });
}

const dogwood = "118 Dogwood Hollow Rd";
const saddle = "42 Saddle Creek Ln";

test.describe("docs/specs/ui-overhaul.md", () => {
  let rich: RichHousehold;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    rich = await seedOffersMockup();
  });

  for (const [label, viewport] of viewports) {
    test(`the buyer sees the mockup's two requests on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);
      await page.goto(`/s/${rich.searchId}/offers`);

      await expect(page.getByRole("heading", { level: 1, name: "Offers" })).toBeVisible();
      await expect(
        page.getByText("Requests for Rae to write an offer. Realti never sends anything to a seller."),
      ).toBeVisible();
      await expect(page.getByRole("article")).toHaveCount(2);

      const sent = card(page, dogwood);
      await expect(sent.getByText("Listed at $515,000")).toBeVisible();
      await expect(sent.getByText("Waiting on Rae")).toBeVisible();
      await expect(sent.getByText("$505,000")).toBeVisible();
      for (const chip of ["Inspection", "Financing", "Appraisal"]) {
        await expect(sent.getByText(chip, { exact: true })).toBeVisible();
      }
      const progress = sent.getByRole("list", { name: "Request progress" });
      await expect(progress.getByRole("listitem")).toHaveText([/^Saved\s*Oct 11$/, /^Sent to Rae\s*Oct 12$/, /^Rae confirms\s*Not yet$/]);
      await expect(sent.getByRole("link", { name: "Message Rae" })).toHaveAttribute(
        "href",
        `/s/${rich.searchId}/homes/${rich.homes.dogwood}#comments`,
      );
      await expect(sent.getByRole("button", { name: "Withdraw" })).toBeVisible();

      const draft = card(page, saddle);
      await expect(draft.getByText("Draft", { exact: true })).toBeVisible();
      await expect(draft.getByText("Only you and Pat can see a draft.")).toBeVisible();
      await expect(draft.getByRole("list", { name: "Request progress" })).toHaveCount(0);
      await expect(draft.getByRole("button", { name: "Send to Rae" })).toBeVisible();
      await expect(draft.getByRole("button", { name: "Edit" })).toBeVisible();

      for (const target of await page.getByRole("main").getByRole("button").all()) {
        const box = await target.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      if (label === "desktop") {
        // Two cards side by side in the 1280px container.
        const [first, second] = await page.getByRole("article").all();
        const a = await first?.boundingBox();
        const b = await second?.boundingBox();
        expect(a && b && Math.abs(a.y - b.y) < 1 && b.x > a.x + a.width).toBe(true);
      }
      expect(await blockingViolations(page)).toEqual([]);
    });
  }

  test("the buyer withdraws a sent request after confirming", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/offers`);

    const sent = card(page, dogwood);
    await sent.getByRole("button", { name: "Withdraw" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Withdraw this request?" });
    await expect(dialog).toBeVisible();
    await settled(page, '[role="alertdialog"]');
    expect(await blockingViolations(page, '[role="alertdialog"]')).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(sent.getByText("Waiting on Rae")).toBeVisible();

    await sent.getByRole("button", { name: "Withdraw" }).click();
    await dialog.getByRole("button", { name: "Withdraw" }).click();
    await expect(page.getByText("Request withdrawn")).toBeVisible();
    await expect(sent.getByText("Withdrawn", { exact: true }).first()).toBeVisible();
    await expect(sent.getByRole("list", { name: "Request progress" }).getByRole("listitem").nth(2)).toHaveText(
      /^Withdrawn\s*[A-Z][a-z]{2} \d{1,2}$/,
    );
    await expect(sent.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
    await expect(sent.getByRole("link", { name: "Message Rae" })).toHaveCount(0);
  });

  test("the buyer edits a draft in a sheet, keeps a bad price, then sends it", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/offers`);

    const draft = card(page, saddle);
    await draft.getByRole("button", { name: "Edit" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit draft" });
    await expect(sheet).toBeVisible();
    const price = sheet.getByLabel("Your price");
    await expect(price).toHaveValue("480,000");
    await expect(sheet.getByRole("button", { name: "Sale of current home" })).toHaveAttribute("aria-pressed", "true");
    await settled(page, '[role="dialog"]');
    expect(await blockingViolations(page, '[role="dialog"]')).toEqual([]);

    await price.fill("a lot");
    await sheet.getByLabel("Note for Rae").fill("Ask about the garage.");
    await sheet.getByRole("button", { name: "Save draft" }).click();
    await expect(sheet.getByText("Check the highlighted fields and try again.")).toBeVisible();
    await expect(price).toHaveValue("a lot");
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await expect(sheet.getByLabel("Note for Rae")).toHaveValue("Ask about the garage.");

    await price.fill("490,000");
    await sheet.getByRole("button", { name: "Appraisal" }).click();
    await sheet.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved")).toBeVisible();
    await expect(sheet).toBeHidden();
    await expect(draft.getByText("$490,000")).toBeVisible();
    await expect(draft.getByText("Appraisal", { exact: true })).toBeVisible();
    await expect(draft.getByText("Ask about the garage.")).toBeVisible();

    await draft.getByRole("button", { name: "Send to Rae" }).click();
    // The dev server has no mail key, so the request is saved and the email warning shows.
    await expect(page.getByText("Sent to Rae", { exact: true }).first()).toBeVisible();
    await expect(draft.getByText("Waiting on Rae")).toBeVisible();
    await expect(draft.getByRole("list", { name: "Request progress" }).getByRole("listitem").nth(1)).toHaveText(
      /^Sent to Rae\s*[A-Z][a-z]{2} \d{1,2}$/,
    );
    await expect(draft.getByRole("button", { name: "Withdraw" })).toBeVisible();
  });

  test("the draft sheet drops unsaved edits when it closes", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/offers`);
    const edit = card(page, saddle).getByRole("button", { name: "Edit" });
    await edit.click();
    const sheet = page.getByRole("dialog", { name: "Edit draft" });
    await sheet.getByLabel("Your price").fill("1");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await edit.click();
    await expect(sheet.getByLabel("Your price")).toHaveValue("480,000");
  });

  test("Back closes the draft sheet", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await page.goto(`/s/${rich.searchId}/offers`);
    await card(page, saddle).getByRole("button", { name: "Edit" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit draft" });
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/offers`);
  });

  test("the partner reads the draft and has no offer actions", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.partner);
    await page.goto(`/s/${rich.searchId}/offers`);
    const draft = card(page, saddle);
    await expect(draft.getByText("$480,000")).toBeVisible();
    await expect(draft.getByText("Only you and Bea can see a draft.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
    await expect(card(page, dogwood).getByRole("link", { name: "Message Rae" })).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
  });

  for (const [label, viewport] of viewports) {
    test(`Message opens the home's Comments tab at the conversation on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      // The realtor's own composer speaks to everyone, never "visible to Rae" (spec § Copy).
      for (const [role, link, composer] of [
        ["buyer", "Message Rae", "Comment, visible to Rae"],
        ["realtor", "Message Bea", "Comment, everyone in this search can see this"],
      ] as const) {
        await signInAs(context, rich.cookies[role]);
        await page.goto(`/s/${rich.searchId}/offers`);
        await card(page, dogwood).getByRole("link", { name: link }).click();
        await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/homes/${rich.homes.dogwood}#comments`);

        const conversation = page.getByRole("region", { name: "Conversation" });
        await expect(conversation).toHaveAttribute("id", "comments");
        await expect(conversation).toBeInViewport();
        await expect(conversation.getByRole("tab", { name: /^Comments \d+$/ })).toHaveAttribute("aria-selected", "true");
        await expect(conversation.getByRole("textbox", { name: composer })).toBeVisible();
      }

      // Back on the household's notes, a #comments link still lands on Comments.
      await signInAs(context, rich.cookies.buyer);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
      const conversation = page.getByRole("region", { name: "Conversation" });
      await conversation.getByRole("tab", { name: /^Household notes \d+$/ }).click();
      await expect(conversation.getByRole("tab", { name: /^Household notes \d+$/ })).toHaveAttribute("aria-selected", "true");
      await page.evaluate(() => {
        window.location.hash = "comments";
      });
      await expect(conversation.getByRole("tab", { name: /^Comments \d+$/ })).toHaveAttribute("aria-selected", "true");
      await expect(conversation).toBeInViewport();
    });
  }

  for (const [label, viewport] of viewports) {
    test(`the realtor confirms a sent request on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.realtor);
      await page.goto(`/s/${rich.searchId}/offers`);
      await expect(page.getByText("Requests for you to write an offer. Realti never sends anything to a seller.")).toBeVisible();
      await expect(page.getByRole("article")).toHaveCount(1);
      await expect(page.getByRole("link", { name: saddle })).toHaveCount(0);
      const nav = page.getByRole("navigation", { name: "Search sections" });
      await expect(nav.getByRole("link", { name: "Offers, 1 waiting" })).toBeVisible();

      const sent = card(page, dogwood);
      await expect(sent.getByText("Waiting on you")).toBeVisible();
      await expect(sent.getByText("Confirming tells Bea you saw it. Nothing is sent to the seller.")).toBeVisible();
      await expect(sent.getByRole("link", { name: "Message Bea" })).toBeVisible();
      await expect(sent.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
      expect(await blockingViolations(page)).toEqual([]);

      await sent.getByRole("button", { name: "Confirm" }).click();
      await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
      await expect(sent.getByText("Confirmed by you")).toBeVisible();
      await expect(sent.getByRole("list", { name: "Request progress" }).getByRole("listitem").nth(2)).toHaveText(
        /^You confirm\s*[A-Z][a-z]{2} \d{1,2}$/,
      );
      await expect(sent.getByRole("button", { name: "Confirm" })).toHaveCount(0);
      await expect(nav.getByRole("link", { name: "Offers", exact: true })).toBeVisible();

      await signInAs(context, rich.cookies.buyer);
      await page.goto(`/s/${rich.searchId}/offers`);
      await expect(card(page, dogwood).getByText("Confirmed by Rae")).toBeVisible();
    });
  }

  test("family gets not found on Offers", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.family);
    await page.goto(`/s/${rich.searchId}/offers`);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByText("$505,000")).toHaveCount(0);
  });
});

test.describe("docs/specs/ui-overhaul.md", () => {
  for (const [label, viewport] of viewports) {
    test(`each role sees its empty Offers on ${label}`, async ({ page, context }) => {
      const rich = await seedNoOffers();
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);
      await page.goto(`/s/${rich.searchId}/offers`);
      await expect(page.getByRole("heading", { name: "No offer requests yet" })).toBeVisible();
      await expect(page.getByText("Open a home and choose Ask Rae to write an offer.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Go to homes" })).toHaveAttribute("href", `/s/${rich.searchId}`);
      expect(await blockingViolations(page)).toEqual([]);

      await signInAs(context, rich.cookies.realtor);
      await page.goto(`/s/${rich.searchId}/offers`);
      await expect(page.getByText("When Bea asks you to write an offer, it shows up here.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Go to homes" })).toHaveCount(0);
      expect(await blockingViolations(page)).toEqual([]);
    });
  }
});
