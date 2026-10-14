import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";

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
