import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedHousehold, seedSignInCode, signInCodeTries } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const viewports = [
  ["phone", phone],
  ["desktop", desktop],
] as const;

async function blockingViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

test.describe("docs/specs/ui-overhaul.md", () => {
  for (const [label, viewport] of viewports) {
    test(`sign in sends a link and says where it went on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/login?callbackUrl=%2Fs%2Fabc%2Foffers");
      await expect(page.getByRole("link", { name: "Realti, home" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Sign in to Realti" })).toBeVisible();
      await expect(page.locator('input[name="callbackUrl"]')).toHaveValue("/s/abc/offers");
      // The house illustration panel is desktop only.
      await expect(page.locator('img[src="/illustrations/house-farmhouse.svg"]')).toBeVisible({
        visible: label === "desktop",
      });
      expect(await blockingViolations(page)).toEqual([]);

      const email = page.getByLabel("Email");
      await email.fill("bea@example");
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      await expect(page.getByText("Check the highlighted fields and try again.")).toBeVisible();
      await expect(email).toHaveValue("bea@example");
      await expect(email).toHaveAttribute("aria-invalid", "true");

      await email.fill("bea@example.com");
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      const title = page.getByRole("heading", { level: 1, name: "Check your email" });
      await expect(title).toBeVisible();
      await expect(title).toBeFocused();
      // docs/specs/sign-in-and-account.md adds the code to this sentence.
      await expect(page.getByText("We sent a sign-in link and a code to bea@example.com.")).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      await page.getByRole("button", { name: "Use a different email" }).click();
      await expect(page.getByLabel("Email")).toBeFocused();
      await expect(page.getByLabel("Email")).toHaveValue("bea@example.com");
    });
  }

  test("an expired or used link lands on sign in with a sentence, not a code", async ({ page }) => {
    await page.setViewportSize(phone);
    // A link whose token was used or expired, as sign in mails it: Better Auth's verify redirects
    // to the error callback with ?error=INVALID_TOKEN.
    const verify = new URL("/api/auth/magic-link/verify", appOrigin);
    verify.searchParams.set("token", "used-or-expired-token");
    verify.searchParams.set("callbackURL", "/s/abc/offers");
    verify.searchParams.set("errorCallbackURL", `/login?callbackUrl=${encodeURIComponent(encodeURIComponent("/s/abc/offers"))}`);
    await page.goto(verify.toString());
    await expect(page).toHaveURL(/\/login\?/);
    const landed = new URL(page.url());
    expect(landed.searchParams.get("error")).toBe("INVALID_TOKEN");
    expect(landed.searchParams.get("callbackUrl")).toBe("/s/abc/offers");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("That link expired. Send a new one.");
    await expect(page.getByText("INVALID_TOKEN")).toHaveCount(0);
    await expect(page.locator('input[name="callbackUrl"]')).toHaveValue("/s/abc/offers");
    expect(await blockingViolations(page)).toEqual([]);

    await page.goto("/login?error=INVALID_TOKEN");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("That link expired. Send a new one.");
    await page.goto("/login?error=failed_to_create_session");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("That link didn't work. Send a new one.");
    await expect(page.getByText("failed_to_create_session")).toHaveCount(0);
  });

  test("sign in keeps only a safe callback", async ({ page }) => {
    await page.goto(`/login?callbackUrl=${encodeURIComponent("//evil.example/s")}`);
    await expect(page.locator('input[name="callbackUrl"]')).toHaveValue("/");
    await page.goto(`/login?callbackUrl=${encodeURIComponent("https://evil.example/s")}`);
    await expect(page.locator('input[name="callbackUrl"]')).toHaveValue("/");
  });
});

// A paste as the browser delivers it, so the field's own paste handling runs.
async function paste(field: Locator, text: string) {
  await field.focus();
  await field.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test.describe("docs/specs/sign-in-and-account.md", () => {
  for (const [label, viewport] of viewports) {
    test(`the emailed code signs in on this device on ${label}`, async ({ page, context }) => {
      await context.clearCookies();
      const household = await seedHousehold();
      await page.setViewportSize(viewport);
      await page.goto(`/login?callbackUrl=${encodeURIComponent(`/s/${household.searchId}`)}`);
      await page.getByLabel("Email").fill("buyer@example.com");
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeFocused();
      await expect(page.getByText("We sent a sign-in link and a code to buyer@example.com.")).toBeVisible();

      const code = page.getByLabel("Code");
      await expect(code).toHaveAttribute("inputmode", "numeric");
      await expect(code).toHaveAttribute("autocomplete", "one-time-code");
      await expect(code).toHaveAttribute("maxlength", "6");
      expect(await blockingViolations(page)).toEqual([]);

      // The dev server sends no mail, so the code the email would carry is written directly.
      await seedSignInCode("buyer@example.com", "482913");

      // A wrong code submits by itself at the sixth digit, says so, and stays in the field.
      await code.pressSequentially("000000");
      const error = page.getByRole("main").getByRole("alert").filter({ hasText: "That code isn't right. Check the email and try again." });
      await expect(error).toBeVisible();
      await expect(code).toHaveValue("000000");
      await expect(code).toHaveAttribute("aria-invalid", "true");
      expect(await blockingViolations(page)).toEqual([]);

      // Send a new email clears the field and its error.
      await page.getByRole("button", { name: "Send a new email" }).click();
      await expect(page.getByText("Sent a new email")).toBeVisible();
      await expect(code).toHaveValue("");
      await expect(error).toHaveCount(0);

      // Its own new code replaced nothing: the dev server couldn't mail it. This one is newer.
      await seedSignInCode("buyer@example.com", "482913");
      if (label === "phone") {
        // Typing ignores anything but digits, and a pasted whole code replaces what's there.
        await code.pressSequentially("482-91");
        await expect(code).toHaveValue("48291");
        await paste(code, "482 913");
      } else {
        // Five digits never reach Better Auth, so they cost no try.
        await code.pressSequentially("48291");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(error).toBeVisible();
        expect(await signInCodeTries("buyer@example.com")).toBe(0);
        await code.press("End");
        await code.pressSequentially("3");
      }
      await expect(page).toHaveURL(`${appOrigin}/s/${household.searchId}`);
      await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
      // The page can tell it was an email sign-in, for the passkey offer.
      const lastLogin = (await context.cookies(appOrigin)).find((cookie) => cookie.name === "better-auth.last_used_login_method");
      expect(lastLogin?.value).toBe("email-otp");
      expect(lastLogin?.httpOnly).toBe(false);

      // Sign out still ends the session the code started.
      await page.getByRole("button", { name: "Your account, Bea" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Sign out" }).click();
      await expect(page).toHaveURL(`${appOrigin}/login`);
      await page.goto(`/s/${household.searchId}`);
      expect(new URL(page.url()).pathname).toBe("/login");
    });
  }

  test("a used-up code says it expired", async ({ page, context }) => {
    await context.clearCookies();
    await seedHousehold();
    await page.setViewportSize(phone);
    await page.goto("/login");
    await page.getByLabel("Email").fill("buyer@example.com");
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await seedSignInCode("buyer@example.com", "482913");
    const code = page.getByLabel("Code");
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    for (const [tries, wrong] of [[1, "000000"], [2, "111111"], [3, "222222"]] as const) {
      await code.fill("");
      await code.pressSequentially(wrong);
      // The message reads the same each time, so wait for the try to land and the form to settle.
      await expect.poll(() => signInCodeTries("buyer@example.com")).toBe(tries);
      await expect(submit).not.toHaveAttribute("aria-busy", "true");
      await expect(page.getByRole("main").getByRole("alert")).toHaveText("That code isn't right. Check the email and try again.");
    }
    await code.fill("");
    await code.pressSequentially("482913");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("That code expired. Send a new email.");
    await expect(code).toHaveValue("482913");
    await expect(page).toHaveURL(/\/login$/);
  });
});
