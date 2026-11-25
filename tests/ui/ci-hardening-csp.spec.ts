import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { expect, test, type BrowserContext } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { photos, verification } from "../../lib/db/schema";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { appOrigin, queryCounterFile } from "./env.mjs";
import { expectResponseHeaders } from "./security-headers";
import { captureCspViolations } from "./csp-violations";
import { seedAccount } from "./seed-account";
import { seedMockupList, serveListImages } from "./seed-list";
import { housePicture } from "./pictures";
import { seedHousehold, seedSignInCode, type SessionCookie } from "./session";

async function signedIn(context: BrowserContext, cookie: SessionCookie) {
  await context.addCookies([{ ...cookie, domain: new URL(appOrigin).hostname, path: "/", secure: sessionCookieSecure, httpOnly: true, sameSite: "Lax" }]);
}

test.describe("docs/specs/ci-hardening.md · RLT-29 browser CSP", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
  });
  test("gallery, all three photo CDNs, dialogs, fonts, blob previews and inline styles work without violations", async ({ context, page }) => {
    const violations = await captureCspViolations(context);
    const rich = await seedMockupList();
    await signedIn(context, rich.cookies.buyer);
    const outbound = await serveListImages(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    await expect(page.getByRole("heading", { level: 1, name: "118 Dogwood Hollow Rd" })).toBeVisible();
    await page.getByRole("button", { name: "See all 6 photos" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    const picture = (await housePicture("https://photos.zillowstatic.com/dogwood.jpg")!).toString("base64");
    for (const host of ["photos.zillowstatic.com", "ssl.cdn-redfin.com", "ap.rdcpix.com"]) {
      const url = `https://${host}/rlt29-csp-photo.jpg`;
      await page.route(url, route => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(picture, "base64") }));
      expect(await page.evaluate(url => new Promise<boolean>(resolve => {
        const image = new Image(); image.onload = () => resolve(true); image.onerror = () => resolve(false); image.src = url; document.body.append(image);
      }), url)).toBe(true);
    }
    expect(await page.evaluate(async base64 => {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
      try {
        const image = new Image(); image.style.width = "17px";
        const loaded = new Promise<boolean>(resolve => { image.onload = () => resolve(true); image.onerror = () => resolve(false); });
        image.src = url; document.body.append(image);
        return await loaded && getComputedStyle(image).width === "17px";
      } finally { URL.revokeObjectURL(url); }
    }, picture)).toBe(true);
    await page.evaluate(() => document.fonts.ready);
    expect(outbound).toEqual([]);
    expect(violations).toEqual([]);
  });

  test("the real browser Blob upload completes and its same-origin photo carries the policy", async ({ context, page, request }) => {
    const violations = await captureCspViolations(context);
    const rich = await seedMockupList();
    await signedIn(context, rich.cookies.buyer);
    await serveListImages(page);
    const picture = await housePicture("https://photos.zillowstatic.com/dogwood.jpg")!;
    let destination = "";
    await page.route("**/api/photos/token", async route => {
      const response = await route.fetch();
      const prepared = await response.json();
      expect(prepared.ok).toBe(true);
      const clientToken = await generateClientTokenFromReadWriteToken({ token: "vercel_blob_rw_fixture_local-only", pathname: prepared.storageKey, maximumSizeInBytes: picture.byteLength, allowedContentTypes: ["image/jpeg"], addRandomSuffix: false, allowOverwrite: true });
      await route.fulfill({ response, json: { ...prepared, clientToken } });
    });
    await page.route("https://vercel.com/api/blob/**", async route => {
      const cors = { "access-control-allow-origin": appOrigin, "access-control-allow-methods": "PUT, OPTIONS", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      destination = route.request().url();
      expect(route.request().method()).toBe("PUT");
      const key = new URL(destination).searchParams.get("pathname")!;
      const bytes = route.request().postDataBuffer();
      expect(bytes).toEqual(picture);
      const { port } = JSON.parse(await readFile(queryCounterFile, "utf8"));
      const seeded = await request.post(`http://127.0.0.1:${port}/seed-blob`, { data: { key, body: bytes!.toString("base64"), contentType: "image/jpeg" } });
      expect(seeded.status()).toBe(204);
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", json: { url: `https://fixture.private.blob.vercel-storage.com/${key}`, downloadUrl: `https://fixture.private.blob.vercel-storage.com/${key}`, pathname: key, contentType: "image/jpeg", contentDisposition: "attachment" } });
    });
    await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
    await page.getByRole("button", { name: "Open photo 1 of 6", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add photos", exact: true }).click();
    await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({ name: "house.jpg", mimeType: "image/jpeg", buffer: picture });
    await expect(page.getByText("Photo added", { exact: true })).toBeVisible();
    expect(destination).toMatch(/^https:\/\/vercel\.com\/api\/blob\/\?pathname=/);
    const [photo] = await getDb().select({ id: photos.id }).from(photos).where(eq(photos.homeId, rich.homes.dogwood));
    expect(photo).toBeDefined();
    const response = await request.get(`/api/photos/${photo.id}`, { headers: { cookie: `${rich.cookies.buyer.name}=${rich.cookies.buyer.value}` } });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("image/webp");
    expect((await response.body()).byteLength).toBeGreaterThan(0);
    await expectResponseHeaders(response, "same-origin uploaded photo");
    expect(violations).toEqual([]);
  });

  test("off-list script and image loads are blocked before any network request", async ({ context, page }) => {
    const violations = await captureCspViolations(context);
    let outbound = 0;
    await page.route("https://rlt29-off-list.example/**", route => { outbound++; return route.abort(); });
    await page.goto("/login");
    await page.evaluate(() => Promise.all([
      new Promise<void>(resolve => { const script = document.createElement("script"); script.onload = script.onerror = () => resolve(); script.src = "https://rlt29-off-list.example/test.js"; document.head.append(script); }),
      new Promise<void>(resolve => { const image = new Image(); image.onload = image.onerror = () => resolve(); image.src = "https://rlt29-off-list.example/test.jpg"; document.body.append(image); }),
    ]));
    await expect.poll(() => violations.map(value => value.directive).sort()).toEqual(["img-src", "script-src-elem"]);
    expect(outbound).toBe(0);
  });

  test("sign-in code and a valid sign-in link navigate without violations", async ({ context, page }) => {
    const violations = await captureCspViolations(context);
    const household = await seedHousehold();
    const target = `/s/${household.searchId}`;
    await page.goto(`/login?callbackUrl=${encodeURIComponent(target)}`);
    await page.getByLabel("Email").fill("buyer@example.com");
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await seedSignInCode("buyer@example.com", "482913");
    const actionRedirect = page.waitForResponse(response => response.request().method() === "POST" && response.headers()["x-action-redirect"] !== undefined);
    await page.getByLabel("Code", { exact: true }).fill("482913");
    const actionResponse = await actionRedirect;
    expect([200, 303]).toContain(actionResponse.status());
    expect(actionResponse.headers()["x-action-redirect"]).toBe(target + ";push");
    await expectResponseHeaders(actionResponse, "Server Action redirect");
    await expect(page).toHaveURL(appOrigin + target);
    await context.clearCookies();
    const token = randomUUID();
    const now = new Date();
    await getDb().insert(verification).values({ id: randomUUID(), identifier: `magic-link:${createHash("sha256").update(token).digest("base64url")}`, value: JSON.stringify({ type: "magic-link", email: "buyer@example.com" }), expiresAt: new Date(Date.now() + 300_000), createdAt: now, updatedAt: now });
    await page.goto(`/api/auth/magic-link/verify?token=${token}&callbackURL=${encodeURIComponent(target)}`);
    await expect(page).toHaveURL(appOrigin + target);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    expect(violations).toEqual([]);
  });

  test("a browser passkey registers and signs in without violations", async ({ context, page }) => {
    const violations = await captureCspViolations(context);
    const account = await seedAccount();
    await page.addInitScript(() => { PublicKeyCredential.isConditionalMediationAvailable = async () => false; });
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
    await signedIn(context, account.devices.current);
    await page.goto("/account");
    await page.getByRole("button", { name: "Add a passkey", exact: true }).click();
    await expect(page.getByText("Passkey added", { exact: true })).toBeVisible();
    await context.clearCookies();
    await page.goto(`/login?callbackUrl=${encodeURIComponent(`/s/${account.searchId}`)}`);
    await page.getByRole("button", { name: "Sign in with a passkey", exact: true }).click();
    await expect(page).toHaveURL(`${appOrigin}/s/${account.searchId}`);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    expect(violations).toEqual([]);
  });

  test("RealtiApp/ bridge messages and native navigation work under the production CSP", async ({ browser }) => {
    const household = await seedHousehold();
    const context = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone) RealtiApp/0.3.0 (4)", viewport: { width: 390, height: 844 } });
    try {
      const violations = await captureCspViolations(context);
      await signedIn(context, household.cookies.buyer);
      await context.addInitScript(() => {
        const messages: unknown[] = [];
        Object.assign(window, { shellMessages: messages, ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) } });
      });
      const page = await context.newPage();
      await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
      await page.goto(`/s/${household.searchId}`);
      await expect(page.locator('[data-slot="tab-bar"]')).toBeHidden();
      await expect.poll(() => page.evaluate(() => typeof window.__realti?.navigate)).toBe("function");
      await expect.poll(() => page.evaluate(() => (window as unknown as { shellMessages: { type: string }[] }).shellMessages.some(message => message.type === "chrome"))).toBe(true);
      await page.evaluate(() => window.__realti?.navigate("/account", "push"));
      await expect(page).toHaveURL(appOrigin + "/account");
      await expect(page.getByText("iPhone app 0.3.0 (build 4)", { exact: true })).toBeVisible();
      expect(violations).toEqual([]);
    } finally { await context.close(); }
  });
});
