import { expect, test } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedBuyerSession, seedSignInCode } from "./session";

test.describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 production runtime", () => {
  test("next start issues a secure session cookie and authenticates a protected page", async ({ context, page }) => {
    await context.route("**/*", (route) => {
      return new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort();
    });
    const buyer = await seedBuyerSession();
    await seedSignInCode("buyer@example.com", "482913");

    const signedIn = await context.request.post("/api/auth/sign-in/email-otp", {
      headers: { origin: appOrigin },
      data: { email: "buyer@example.com", otp: "482913" },
    });
    expect(signedIn.ok()).toBe(true);
    const cookies = signedIn.headersArray().filter((header) => header.name.toLowerCase() === "set-cookie");
    const session = cookies.find((header) => header.value.startsWith("__Secure-better-auth.session_token="));
    expect(session, "next start must issue the production session cookie; next dev must fail this proof").toBeDefined();
    expect(session!.value).toMatch(/; Secure(?:;|$)/i);
    expect(session!.value).toMatch(/; HttpOnly(?:;|$)/i);
    expect(session!.value).toMatch(/; SameSite=Lax(?:;|$)/i);

    await page.goto(`/s/${buyer.searchId}`);
    await expect(page).toHaveURL(`${appOrigin}/s/${buyer.searchId}`);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
  });
});
