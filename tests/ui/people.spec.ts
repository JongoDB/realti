import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { clearName } from "./seed-account";
import { countRows, seedInvites } from "./seed-rest";
import type { SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

type Seeded = Awaited<ReturnType<typeof seedInvites>>;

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

function region(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

test.describe("docs/specs/ui-overhaul.md and docs/specs/ci-hardening.md · RLT-28", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    seeded = await seedInvites();
  });

  for (const [label, viewport] of viewports) {
    test(`the buyer sees the roster, pending invites, and their profile on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.buyer);
      await page.goto(`/s/${seeded.searchId}/members`);

      await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
      await expect(page.getByText("4 people in Lake Norman search.")).toBeVisible();
      const roster = region(page, "In this search").getByRole("listitem");
      await expect(roster).toHaveText([
        /^B?\s*Bea\s*\(you\)\s*buyer@example\.com\s*Buyer$/,
        /^P?\s*Pat\s*partner@example\.com\s*Partner$/,
        /^G?\s*Gran\s*family@example\.com\s*Family\/friend$/,
        /^R?\s*Rae\s*realtor@example\.com\s*Buyer's agent$/,
      ]);
      const invited = region(page, "Invited").getByRole("listitem");
      // The revoked and expired invites are gone; the open ones show their role and expiry.
      await expect(invited).toHaveCount(3);
      await expect(invited.filter({ hasText: "sam@example.com" })).toContainText(/Partner · Expires [A-Z][a-z]{2} \d{1,2}/);
      await expect(page.getByText("eve@example.com")).toHaveCount(0);
      await expect(page.getByText("ray@example.com")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Invite", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(6);
      await expect(region(page, "Your profile")).toHaveText(/^Your name:\s*Bea\s*Change$/);
      await expect(page.getByRole("textbox", { name: "Search name" })).toHaveCount(0);
      for (const target of await page.getByRole("main").getByRole("button").all()) {
        expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect(await blockingViolations(page)).toEqual([]);
    });
  }

  test("the invite sheet closes on Back and keeps the email after an error", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}/members`);

    const invite = page.getByRole("button", { name: "Invite", exact: true });
    await invite.click();
    const sheet = page.getByRole("dialog", { name: "Invite someone" });
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(`${appOrigin}/s/${seeded.searchId}/members`);

    await invite.click();
    await expect(sheet).toBeVisible();
    const roles = sheet.getByRole("radiogroup", { name: "Role" }).getByRole("radio");
    await expect(roles).toHaveText(["Partner", "Family/friend", "Buyer's agent"]);
    await expect(sheet.getByRole("radio", { name: "Partner" })).toHaveAttribute("aria-checked", "true");
    await expect(sheet.getByText("Sees everything you see, including household notes and offer drafts.")).toBeVisible();
    await sheet.getByRole("radio", { name: "Family/friend" }).click();
    await expect(sheet.getByText("Sees homes, votes, and comments. Not household notes or offers.")).toBeVisible();
    await settled(page, '[role="dialog"]');
    expect(await blockingViolations(page, '[role="dialog"]')).toEqual([]);

    const email = sheet.getByLabel("Email");
    await email.fill("cousin at example");
    await sheet.getByRole("button", { name: "Send invite" }).click();
    await expect(sheet.getByText("Check the highlighted fields and try again.")).toBeVisible();
    await expect(email).toHaveValue("cousin at example");
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(sheet.getByRole("radio", { name: "Family/friend" })).toHaveAttribute("aria-checked", "true");

    await email.fill("partner@example.com");
    await sheet.getByRole("button", { name: "Send invite" }).click();
    await expect(sheet.getByText("They're already in this search.")).toBeVisible();

    // The guarded E2E mailer explicitly fails this fixture recipient; no provider key is involved.
    await email.fill("cousin@example.com");
    await sheet.getByRole("button", { name: "Send invite" }).click();
    await expect(sheet).toBeHidden();
    await expect(invite).toBeFocused();
    await expect(page.getByText("The invite is saved, but the email to cousin@example.com didn't send.")).toBeVisible();
    const row = region(page, "Invited").getByRole("listitem").filter({ hasText: "cousin@example.com" });
    await expect(row).toContainText("Family/friend · Expires");
    await expect(row.getByText("Invite email didn't send")).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);

    await row.getByRole("button", { name: "Resend" }).click();
    await expect(page.getByText("The invite is saved, but the email to cousin@example.com didn't send.").first()).toBeVisible();
    await expect(region(page, "Invited").getByRole("listitem").filter({ hasText: "cousin@example.com" })).toHaveCount(1);
    await expect(
      region(page, "Invited").getByRole("listitem").filter({ hasText: "cousin@example.com" }).getByText("Invite email didn't send"),
    ).toBeVisible();
  });

  for (const [label, viewport] of viewports) {
    test(`the buyer removes a member after confirming on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.buyer);
      await page.goto(`/s/${seeded.searchId}/members`);

      await page.getByRole("button", { name: "More for Rae" }).click();
      await page.getByRole("menuitem", { name: "Remove from search" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Remove Rae?" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Rae loses access to Lake Norman search right away. Their votes and comments stay.");
      await settled(page, '[role="alertdialog"]');
      expect(await blockingViolations(page, '[role="alertdialog"]')).toEqual([]);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      // The dialog opened from a menu, so focus goes back to the More button, not to the page.
      await expect(page.getByRole("button", { name: "More for Rae" })).toBeFocused();
      expect(await countRows("memberships_active", seeded.searchId)).toBe(4);

      await page.getByRole("button", { name: "More for Rae" }).click();
      await page.getByRole("menuitem", { name: "Remove from search" }).click();
      await dialog.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByText("Rae removed")).toBeVisible();
      await expect(region(page, "In this search").getByRole("listitem")).toHaveCount(3);
      await expect(page.getByText("3 people in Lake Norman search.")).toBeVisible();
      expect(await countRows("memberships_active", seeded.searchId)).toBe(3);
    });
  }

  test("the buyer cancels a pending invite after confirming", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, seeded.cookies.buyer);
    await page.goto(`/s/${seeded.searchId}/members`);
    await page.getByRole("button", { name: "More for sam@example.com" }).click();
    await page.getByRole("menuitem", { name: "Cancel invite" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Cancel the invite to sam@example.com?" });
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "More for sam@example.com" })).toBeFocused();
    await expect(region(page, "Invited").getByText("sam@example.com")).toBeVisible();
    await page.getByRole("button", { name: "More for sam@example.com" }).click();
    await page.getByRole("menuitem", { name: "Cancel invite" }).click();
    await dialog.getByRole("button", { name: "Cancel invite" }).click();
    await expect(page.getByText("Invite canceled")).toBeVisible();
    await expect(region(page, "Invited").getByText("sam@example.com")).toHaveCount(0);
    expect(await countRows("invitations_pending", seeded.searchId)).toBe(3);
  });

  for (const [label, viewport] of viewports) {
    test(`the partner sees no admin controls on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.partner);
      await page.goto(`/s/${seeded.searchId}/members`);
      await expect(region(page, "In this search").getByRole("listitem")).toHaveCount(4);
      await expect(page.getByText("Pat (you)")).toBeVisible();
      await expect(page.getByText("Only Bea can invite or remove people.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Invite", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Resend" })).toHaveCount(0);
      await expect(page.getByText("sam@example.com")).toBeVisible();
      await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
      expect(await blockingViolations(page)).toEqual([]);
    });
  }

  for (const [label, viewport] of viewports) {
    test(`Search settings renames the search for the buyer on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.buyer);
      await page.goto(`/s/${seeded.searchId}`);
      await page.getByRole("button", { name: "Your account, Bea" }).click();
      await page.getByRole("menuitem", { name: "Search settings" }).click();
      await expect(page).toHaveURL(`${appOrigin}/s/${seeded.searchId}/settings`);
      await expect(page.getByRole("heading", { level: 1, name: "Search settings" })).toBeVisible();

      const field = page.getByRole("textbox", { name: "Search name" });
      await expect(field).toHaveValue("Lake Norman search");
      await field.fill("   ");
      await page.getByRole("button", { name: "Rename search" }).click();
      await expect(page.getByText("Check the highlighted fields and try again.")).toBeVisible();
      await expect(field).toHaveValue("   ");
      expect(await blockingViolations(page)).toEqual([]);

      await field.fill("Lake Norman and Mooresville");
      await page.getByRole("button", { name: "Rename search" }).click();
      await expect(page.getByText("Search renamed")).toBeVisible();
      if (label === "desktop") {
        await expect(page.getByRole("banner").getByText("Lake Norman and Mooresville")).toBeVisible();
      }
      await page.goto(`/s/${seeded.searchId}/members`);
      await expect(page.getByText("4 people in Lake Norman and Mooresville.")).toBeVisible();
    });
  }

  test("Search settings shows the name as text to everyone else", async ({ page, context }) => {
    await page.setViewportSize(phone);
    for (const role of ["partner", "family", "realtor"] as const) {
      await signInAs(context, seeded.cookies[role]);
      await page.goto(`/s/${seeded.searchId}/settings`);
      await expect(region(page, "Search name").getByText("Lake Norman search")).toBeVisible();
      await expect(page.getByText("Only Bea can rename this search.")).toBeVisible();
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.getByRole("main").getByRole("button")).toHaveText(["Leave search"]);
    }
    expect(await blockingViolations(page)).toEqual([]);
  });
});

test.describe("docs/specs/sign-in-and-account.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    seeded = await seedInvites();
  });

  for (const [label, viewport] of viewports) {
    test(`Your profile links to the Account page to change or add a name on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.cookies.partner);
      await page.goto(`/s/${seeded.searchId}/members`);
      const profile = region(page, "Your profile");
      await expect(profile).toHaveText(/^Your name:\s*Pat\s*Change$/);
      await expect(profile.getByRole("textbox")).toHaveCount(0);
      const change = profile.getByRole("link", { name: "Change" });
      expect((await change.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await blockingViolations(page)).toEqual([]);
      await change.click();
      await expect(page).toHaveURL(`${appOrigin}/account`);
      await expect(page.getByRole("region", { name: "Profile" }).getByLabel("Display name")).toHaveValue("Pat");

      await clearName("partner@example.com");
      await page.goto(`/s/${seeded.searchId}/members`);
      await expect(profile).toHaveText(/^Add your name so people see it instead of your email\.\s*Add your name$/);
      expect(await blockingViolations(page)).toEqual([]);
      await profile.getByRole("link", { name: "Add your name" }).click();
      await expect(page).toHaveURL(`${appOrigin}/account`);
      await expect(page.getByRole("region", { name: "Profile" }).getByLabel("Display name")).toHaveValue("");
    });
  }
});
