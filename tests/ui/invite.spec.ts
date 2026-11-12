import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { countRows, seedInvites } from "./seed-rest";
import { seedSignInCode, type SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

type Seeded = Awaited<ReturnType<typeof seedInvites>>;

const codes = /invite_revoked|invite_expired|invite_email_mismatch|INVALID_TOKEN/;

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

async function blockingViolations(page: Page) {
  // The route body can commit before Next's streamed metadata. Audit the settled
  // page, and keep a missing document title a failure rather than ignoring it.
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

async function expectNoCodes(page: Page) {
  await expect(page.getByRole("main")).not.toContainText(codes);
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
    seeded = await seedInvites();
  });

  for (const [label, viewport] of viewports) {
    test(`a signed-out guest sees the invite and gets a sign-in link on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/invite/${seeded.invites.open.token}`);
      // The invite page is never sent through sign in.
      await expect(page).toHaveURL(`${appOrigin}/invite/${seeded.invites.open.token}`);
      await expect(page.getByRole("heading", { level: 1, name: "Lake Norman search" })).toBeVisible();
      await expect(page.getByText("Bea invited you to join as a partner.")).toBeVisible();
      await expect(page.getByText("Partner", { exact: true })).toBeVisible();
      await expect(page.getByText("You'll see everything Bea sees, including household notes and offer drafts.")).toBeVisible();
      await expect(page.getByLabel("Invited email")).toHaveValue("sam@example.com");
      await expect(page.getByLabel("Invited email")).toHaveAttribute("readonly", "");
      await expect(page.getByText(/This invite expires [A-Z][a-z]{2} \d{1,2}\./)).toBeVisible();
      await expectNoCodes(page);
      expect(await blockingViolations(page)).toEqual([]);

      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
      await expect(page.getByText("We sent a sign-in link and a code to sam@example.com.")).toBeVisible();
      await page.getByRole("link", { name: "Send another link" }).click();
      await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
    });
  }

  test("an expired sign-in link comes back to the invite as a sentence", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto(`/invite/${seeded.invites.family.token}?error=INVALID_TOKEN`);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("That link expired. Send a new one.");
    await expect(page.getByText("Bea invited you to join as a family/friend.")).toBeVisible();
    await expectNoCodes(page);
  });

  for (const [label, viewport] of viewports) {
    test(`expired and canceled invites say so with one next step on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/invite/${seeded.invites.expired.token}`);
      await expect(page.getByRole("heading", { level: 1, name: "This invite expired" })).toBeVisible();
      await expect(page.getByText("Invites last 14 days. Ask the person who invited you to send a new one.")).toBeVisible();
      await expect(page.getByRole("main").getByRole("link")).toHaveText(["Sign in"]);
      await expect(page.getByText("eve@example.com")).toHaveCount(0);
      await expectNoCodes(page);
      expect(await blockingViolations(page)).toEqual([]);

      await signInAs(context, seeded.cookies.partner);
      await page.goto(`/invite/${seeded.invites.revoked.token}`);
      await expect(page.getByRole("heading", { level: 1, name: "This invite isn't active anymore" })).toBeVisible();
      await expect(page.getByRole("main").getByRole("link")).toHaveText(["Go to your searches"]);
      await expectNoCodes(page);
      expect(await blockingViolations(page)).toEqual([]);

      await page.goto(`/invite/${"ab".repeat(32)}`);
      await expect(page.getByRole("heading", { level: 1, name: "This invite isn't active anymore" })).toBeVisible();
    });
  }

  test("a different account sees both emails, signs out, and comes back to the invite", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, seeded.extra.mismatch);
    await page.goto(`/invite/${seeded.invites.open.token}`);
    await expect(page.getByRole("heading", { level: 1, name: "This invite is for a different email" })).toBeVisible();
    await expect(page.getByText("It was sent to sam@example.com. You're signed in as sam.other@example.com.")).toBeVisible();
    await expect(page.getByText("Lake Norman search")).toBeVisible();
    await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
    await expectNoCodes(page);
    expect(await blockingViolations(page)).toEqual([]);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Lake Norman search" })).toBeVisible();
    await expect(page).toHaveURL(`${appOrigin}/invite/${seeded.invites.open.token}`);
    await expect(page.getByLabel("Invited email")).toHaveValue("sam@example.com");
    await expect(page.getByText("sam.other@example.com")).toHaveCount(0);
  });

  for (const [label, viewport] of viewports) {
    test(`the invited person accepts and lands in the search on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, seeded.extra.sam);
      await page.goto(`/invite/${seeded.invites.open.token}`);
      await expect(page.getByText("Signed in as sam@example.com")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);
      const before = await countRows("memberships_active", seeded.searchId);
      await page.getByRole("button", { name: "Accept" }).click();
      await expect(page).toHaveURL(`${appOrigin}/s/${seeded.searchId}`);
      expect(await countRows("memberships_active", seeded.searchId)).toBe(before + 1);
    });
  }
});

test.describe("docs/specs/sign-in-and-account.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
    seeded = await seedInvites();
  });

  for (const [label, viewport] of viewports) {
    test(`the invite's emailed code signs the guest in and brings them back to Accept on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/invite/${seeded.invites.open.token}`);
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
      const code = page.getByLabel("Code");
      await expect(code).toHaveAttribute("inputmode", "numeric");
      await expect(code).toHaveAttribute("autocomplete", "one-time-code");
      await expect(page.getByRole("link", { name: "Send another link" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      await seedSignInCode("sam@example.com", "482913");
      await code.pressSequentially("000000");
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "That code isn't right. Check the email and try again.",
      );
      await expect(code).toHaveValue("000000");
      expect(await blockingViolations(page)).toEqual([]);

      await code.fill("");
      await code.pressSequentially("482913");
      await expect(page).toHaveURL(`${appOrigin}/invite/${seeded.invites.open.token}`);
      await expect(page.getByText("Signed in as sam@example.com")).toBeVisible();
      await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
    });
  }
});
