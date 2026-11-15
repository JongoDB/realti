import { expect, test } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedSignInCode } from "./session";

test.describe("docs/specs/native-apps.md", () => {
  test("native sign-in shares one session with the web view through a single-use handoff", async ({ request, page }) => {
    const code = "482913";
    await seedSignInCode("native-auth@example.com", code);
    const signedIn = await request.post("/api/auth/sign-in/email-otp", {
      headers: { "expo-origin": "realti://", "User-Agent": "RealtiApp/0.2.0 (1; iPhone; iOS 27)" },
      data: { email: "native-auth@example.com", otp: code },
    });
    expect(signedIn.ok()).toBe(true);
    const response = await request.post("/api/native/handoff", { headers: { "X-Realti-App": "0.2.0/1" } });
    expect(response.status()).toBe(200);
    expect(response.headers()["set-cookie"]).toContain("Max-Age=");
    const { token } = await response.json();
    const handed = await page.request.get("/api/native/handoff?to=%2Faccount", {
      headers: { "X-Realti-App": "0.2.0/1", "X-Realti-Handoff": token }, maxRedirects: 0,
    });
    expect(handed.status()).toBe(303);
    expect(handed.headers().location).toBe("/account");
    await page.goto("/account");
    await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
    await expect(page.getByText("Realti app on iPhone", { exact: true })).toBeVisible();
    const used = await page.request.get("/api/native/handoff?to=realti%3A%2F%2Fbad", {
      headers: { "X-Realti-App": "0.2.0/1", "X-Realti-Handoff": token }, maxRedirects: 0,
    });
    expect(used.headers().location).toBe("/login?callbackUrl=%2F");
  });

  test("native routes reject browser email requests and app links offer a browser fallback", async ({ request, page }) => {
    for (const [method, path] of [["POST", "/api/native/sign-in/email"], ["POST", "/api/native/handoff"], ["GET", "/api/native/handoff"]]) {
      const response = await request.fetch(path!, { method, headers: { "X-Realti-App": "0.2.0/1", origin: appOrigin } });
      expect(response.status()).toBe(403);
      expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
    }
    const invalid = await request.get("/api/auth/magic-link/verify?token=bad&callbackURL=realti%3A%2F%2Fsign-in", { maxRedirects: 0 });
    expect(invalid.status()).toBe(400);
    expect(invalid.headers().location).toBeUndefined();
    for (const callbackURL of ["realti://evil/path", "realti:evil", "REALTI://evil"]) {
      const reset = await request.get(`/api/auth/reset-password/x?${new URLSearchParams({ callbackURL })}`, { maxRedirects: 0 });
      expect(reset.status()).toBe(400);
      expect(reset.headers().location).toBeUndefined();
    }
    const unknown = await request.get("/api/native/sign-in/link-error?error=attacker-chosen-text");
    expect(await unknown.json()).toEqual({ ok: false, code: "unknown" });
    await page.goto("/app/sign-in?token=example-token");
    await expect(page.getByRole("heading", { name: "Finish signing in in the app" })).toBeVisible();
    await page.getByRole("link", { name: "Sign in on this browser instead" }).click();
    await expect(page).toHaveURL(/\/login\?error=INVALID_TOKEN/);
    const aasa = await request.get("/.well-known/apple-app-site-association", { maxRedirects: 0 });
    expect(aasa.status()).toBe(404);
    expect(aasa.headers()["content-type"]).toContain("application/json");
    expect(aasa.headers().location).toBeUndefined();
  });
});
