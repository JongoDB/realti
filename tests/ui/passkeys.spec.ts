import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { ageSession, countSessions, passkeysOf, seedAccount } from "./seed-account";
import { seedSignInCode, type SessionCookie } from "./session";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const hourMs = 60 * 60 * 1000;

type Seeded = Awaited<ReturnType<typeof seedAccount>>;

async function blockOffHost(page: Page) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") return route.abort();
    return route.continue();
  });
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  // A production server's cookie is __Secure-, which a browser keeps only when it's marked Secure.
  const where = cookie.name.startsWith("__Secure-")
    ? { domain: new URL(appOrigin).hostname, path: "/", secure: true }
    : { url: appOrigin, secure: false };
  await context.addCookies([{ ...cookie, ...where, httpOnly: true, sameSite: "Lax" }]);
}

// A built-in authenticator that always passes user verification, like Touch ID on a Mac
// (docs/specs/sign-in-and-account.md § Testing). It lives as long as this page.
async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  return { cdp, authenticatorId };
}

async function blockingViolations(page: Page) {
  // Waits out enter animations (a spinner's never ends), so axe reads settled colors.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => null)),
    ),
  );
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

function region(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

function passkeyRows(page: Page) {
  return region(page, "Passkeys").getByRole("listitem");
}

async function lastLoginCookie(context: BrowserContext) {
  return (await context.cookies(appOrigin)).find((cookie) => cookie.name === "better-auth.last_used_login_method");
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Your account, Bea" }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(`${appOrigin}/login`);
}

function offerSheet(page: Page) {
  return page.getByRole("dialog", { name: "Sign in faster next time" });
}

test.describe("docs/specs/sign-in-and-account.md", () => {
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    await blockOffHost(page);
    seeded = await seedAccount();
  });

  test("adds a passkey on /account, signs in with it, then renames and removes it", async ({ page, context }) => {
    await page.setViewportSize(phone);
    // Exercise the button sign-in. An always-successful virtual authenticator otherwise also
    // answers conditional autofill on /login immediately, signing back in during sign out.
    await page.addInitScript(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => false;
    });
    await addAuthenticator(page);
    await signInAs(context, seeded.devices.current);
    await page.goto("/account");

    const passkeys = region(page, "Passkeys");
    await expect(passkeys.getByText("No passkeys yet.")).toBeVisible();
    await expect(
      passkeys.getByText("Sign in with your face, fingerprint, or screen lock. Removing one here doesn't delete it from your device."),
    ).toBeVisible();
    await expect(passkeys.getByText("Confirm it's you")).toHaveCount(0);
    await passkeys.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("Passkey added")).toBeVisible();
    // Named for this browser by the server; this authenticator doesn't sync.
    await expect(passkeyRows(page)).toHaveText([/^Chrome on \w+\s*Added [A-Z][a-z]{2} \d{1,2}$/]);
    const [stored] = await passkeysOf(seeded.bea);
    expect(stored?.name).toMatch(/^Chrome on /);
    expect(stored?.backedUp).toBe(false);
    await expect(passkeys.getByText("No passkeys yet.")).toHaveCount(0);
    expect(await blockingViolations(page)).toEqual([]);

    // This device has one now, so the offer after an email sign-in doesn't ask for another.
    expect(await page.evaluate(() => window.localStorage.getItem("realti.passkeyOffer"))).toBe("added");
    await context.addCookies([
      { name: "better-auth.last_used_login_method", value: "magic-link", url: appOrigin, sameSite: "Lax", secure: false },
    ]);
    await page.goto(`/s/${seeded.searchId}`);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(offerSheet(page)).toHaveCount(0);

    // Signed out, the passkey signs in and lands on the callback.
    await signOut(page);
    await page.goto(`/login?callbackUrl=${encodeURIComponent(`/s/${seeded.searchId}`)}`);
    await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "email webauthn");
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page).toHaveURL(`${appOrigin}/s/${seeded.searchId}`);
    // Passkey sign-in replaces the document. The URL changes before its responsive CSS loads;
    // without it both server-rendered account buttons are briefly exposed to role locators.
    await page.waitForLoadState("load");
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    expect((await lastLoginCookie(context))?.value).toBe("passkey");
    // A passkey sign-in doesn't offer another passkey.
    await expect(offerSheet(page)).toHaveCount(0);

    // Rename it: blank doesn't pass, and what's typed stays.
    await page.goto("/account");
    const row = passkeyRows(page).first();
    await row.getByRole("button", { name: /^More for Chrome on / }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const sheet = page.getByRole("dialog", { name: "Rename passkey" });
    const name = sheet.getByLabel("Name");
    await expect(name).toHaveValue(/^Chrome on /);
    await name.fill("   ");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByText("Check the highlighted fields and try again.")).toBeVisible();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await name.fill("  Work laptop ");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Passkey renamed")).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(passkeyRows(page)).toHaveText([/^Work laptop\s*Added /]);
    await expect(row.getByRole("button", { name: "More for Work laptop" })).toBeFocused();
    // Opened again, it starts from the saved name.
    await row.getByRole("button", { name: "More for Work laptop" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(sheet.getByLabel("Name")).toHaveValue("Work laptop");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(row.getByRole("button", { name: "More for Work laptop" })).toBeFocused();

    // Remove it.
    await row.getByRole("button", { name: "More for Work laptop" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove this passkey?" });
    await expect(confirm.getByText("You can still sign in with an email link.")).toBeVisible();
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("Passkey removed")).toBeVisible();
    await expect(passkeys.getByText("No passkeys yet.")).toBeVisible();
    await expect(passkeys.getByRole("heading", { name: "Passkeys" })).toBeFocused();
    expect(await passkeysOf(seeded.bea)).toHaveLength(0);

    // The device still holds it, but Realti no longer accepts it.
    // Restore conditional autofill for the rejected-key/rearming check below. Sign out is a
    // client navigation, so this stays in effect on /login without changing the button test.
    await page.evaluate(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => true;
    });
    await signOut(page);
    let challenges = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/auth/passkey/generate-authenticate-options") challenges += 1;
    });
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "That passkey isn't set up for Realti here. Email yourself a sign-in link instead.",
    );
    await expect(page).toHaveURL(`${appOrigin}/login`);
    // The button's sign-in, then autofill waiting again after the failure.
    await expect.poll(() => challenges).toBeGreaterThanOrEqual(2);
  });

  // The logo links to "/", which a production build prefetches; signed out, that's a redirect to
  // /login. A passkey sign-in that moved on inside the app replayed it and stayed on /login until a
  // reload. Only E2E_NEXT=start prefetches, so under next dev this checks the plain sign-in.
  test("a passkey sign-in from plain /login lands on the home page", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    // The button's sign-in, as the owner used it. This authenticator would also answer the email
    // field's autofill at once, signing in before the button is pressed; both end in goToCallback.
    await page.addInitScript(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => false;
    });
    await addAuthenticator(page);
    await signInAs(context, seeded.devices.current);
    await page.goto("/account");
    await region(page, "Passkeys").getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("Passkey added")).toBeVisible();
    await signOut(page);

    const prefetchedHome = page
      .waitForRequest((request) => new URL(request.url()).pathname === "/" && request.headers()["rsc"] === "1", {
        timeout: 10_000,
      })
      .catch(() => null);
    await page.goto("/login");
    await prefetchedHome;
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    // Home is her one search.
    await expect(page).toHaveURL(`${appOrigin}/s/${seeded.searchId}`);
    expect((await lastLoginCookie(context))?.value).toBe("passkey");
  });

  test("a session older than 24 hours confirms with the emailed code before adding a passkey", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    await addAuthenticator(page);
    await ageSession(seeded.devices.current, 25 * hourMs);
    await signInAs(context, seeded.devices.current);
    await page.goto("/account");

    const passkeys = region(page, "Passkeys");
    await expect(passkeys.getByRole("heading", { level: 3, name: "Confirm it's you" })).toBeVisible();
    await expect(passkeys.getByText("We'll email you a code first.")).toBeVisible();
    await expect(passkeys.getByRole("button", { name: "Add a passkey" })).toHaveCount(0);
    expect(await blockingViolations(page)).toEqual([]);

    await passkeys.getByRole("button", { name: "Email me a code" }).click();
    const code = passkeys.getByLabel("Code");
    await expect(code).toBeFocused();
    await expect(passkeys.getByText("We sent a sign-in link and a code to buyer@example.com.")).toBeVisible();
    // The dev server sends no mail, so the code the email would carry is written directly.
    await seedSignInCode("buyer@example.com", "482913");
    await code.pressSequentially("000000");
    await expect(passkeys.getByRole("alert")).toHaveText("That code isn't right. Check the email and try again.");
    expect(await blockingViolations(page)).toEqual([]);
    await code.fill("");
    await code.pressSequentially("482913");

    // A fresh session replaced the old one, and adding waits for a click.
    const add = passkeys.getByRole("button", { name: "Add a passkey" });
    await expect(add).toBeVisible();
    await expect(add).toBeFocused();
    await expect(passkeys.getByText("Confirm it's you")).toHaveCount(0);
    expect(await passkeysOf(seeded.bea)).toHaveLength(0);
    // The other two devices stay signed in; the confirmed session took this one's place.
    expect(await countSessions(seeded.bea)).toBe(3);
    expect((await lastLoginCookie(context))?.value).toBe("email-otp");
    await expect(page).toHaveURL(`${appOrigin}/account`);

    await add.click();
    await expect(page.getByText("Passkey added")).toBeVisible();
    await expect(passkeyRows(page)).toHaveCount(1);
  });

  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`offers a passkey after an email sign-in, and Not now puts it off, on ${label}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await addAuthenticator(page);
      await signInAs(context, seeded.devices.current);
      await context.addCookies([
        { name: "better-auth.last_used_login_method", value: "magic-link", url: appOrigin, sameSite: "Lax", secure: false },
      ]);

      // Never on the Account page.
      await page.goto("/account");
      await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
      await page.waitForTimeout(1000);
      await expect(offerSheet(page)).toHaveCount(0);

      await page.goto(`/s/${seeded.searchId}`);
      const sheet = offerSheet(page);
      await expect(sheet).toBeVisible();
      await expect(sheet.getByText("Use your face, fingerprint, or screen lock instead of waiting for an email.")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Set up a passkey" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      // At most once per page load: moving between the search's pages doesn't bring it back.
      await sheet.getByRole("button", { name: "Not now" }).click();
      await expect(sheet).toHaveCount(0);
      const stored = await page.evaluate(() => window.localStorage.getItem("realti.passkeyOffer"));
      expect(Number(stored)).toBeGreaterThan(Date.now() - 60_000);
      await page.reload();
      await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
      await page.waitForTimeout(1000);
      await expect(offerSheet(page)).toHaveCount(0);

      // 31 days later it asks again; a code sign-in counts as an email sign-in too.
      await page.evaluate(() =>
        window.localStorage.setItem("realti.passkeyOffer", String(Date.now() - 31 * 24 * 60 * 60 * 1000)),
      );
      await context.addCookies([
        { name: "better-auth.last_used_login_method", value: "email-otp", url: appOrigin, sameSite: "Lax", secure: false },
      ]);
      await page.reload();
      await expect(offerSheet(page)).toBeVisible();
      await offerSheet(page).getByRole("button", { name: "Set up a passkey" }).click();
      await expect(page.getByText("Passkey added")).toBeVisible();
      await expect(offerSheet(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.localStorage.getItem("realti.passkeyOffer"))).toBe("added");
      expect(await passkeysOf(seeded.bea)).toHaveLength(1);
      await page.reload();
      await page.waitForTimeout(1000);
      await expect(offerSheet(page)).toHaveCount(0);
    });
  }

  test("doesn't offer a passkey after a passkey sign-in, or without a built-in authenticator", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, seeded.devices.current);
    // No authenticator on this device.
    await context.addCookies([
      { name: "better-auth.last_used_login_method", value: "magic-link", url: appOrigin, sameSite: "Lax", secure: false },
    ]);
    await page.goto(`/s/${seeded.searchId}`);
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(offerSheet(page)).toHaveCount(0);

    await addAuthenticator(page);
    await context.addCookies([
      { name: "better-auth.last_used_login_method", value: "passkey", url: appOrigin, sameSite: "Lax", secure: false },
    ]);
    await page.reload();
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(offerSheet(page)).toHaveCount(0);

    // An email sign-in more than 24 hours ago can't add a passkey without confirming on /account.
    await ageSession(seeded.devices.current, 25 * hourMs);
    await context.addCookies([
      { name: "better-auth.last_used_login_method", value: "magic-link", url: appOrigin, sameSite: "Lax", secure: false },
    ]);
    await page.reload();
    await expect(page.getByRole("button", { name: "Your account, Bea" })).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(offerSheet(page)).toHaveCount(0);
  });

  test("the offer stops asking when this device already has a passkey for Realti", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await addAuthenticator(page);
    await signInAs(context, seeded.devices.current);
    await page.goto("/account");
    await region(page, "Passkeys").getByRole("button", { name: "Add a passkey" }).click();
    await expect(passkeyRows(page)).toHaveCount(1);

    // Storage was cleared since, so the offer asks; the browser refuses a second passkey.
    await page.evaluate(() => window.localStorage.clear());
    await context.addCookies([
      { name: "better-auth.last_used_login_method", value: "email-otp", url: appOrigin, sameSite: "Lax", secure: false },
    ]);
    await page.goto(`/s/${seeded.searchId}`);
    await offerSheet(page).getByRole("button", { name: "Set up a passkey" }).click();
    await expect(offerSheet(page)).toHaveCount(0);
    await expect(page.getByText("Couldn't add a passkey. Try again from your Account page.")).toHaveCount(0);
    expect(await page.evaluate(() => window.localStorage.getItem("realti.passkeyOffer"))).toBe("added");
    expect(await passkeysOf(seeded.bea)).toHaveLength(1);
  });

  test("a browser without passkey autofill asks for a challenge only when the button is used", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.addInitScript(() => {
      PublicKeyCredential.isConditionalMediationAvailable = async () => false;
    });
    await addAuthenticator(page);
    let challenges = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/auth/passkey/generate-authenticate-options") challenges += 1;
    });
    await page.goto("/login");
    const button = page.getByRole("button", { name: "Sign in with a passkey" });
    await expect(button).toBeVisible();
    // The device has no passkey for Realti, so the browser's prompt ends as cancelled.
    await button.click();
    await expect.poll(() => challenges).toBe(1);
    await expect(button).not.toHaveAttribute("aria-busy", "true");
    await page.waitForTimeout(2500);
    expect(challenges).toBe(1);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  });

  test("sign in shows the passkey button with an or divider, and stays accessible", async ({ page }) => {
    await page.setViewportSize(phone);
    // Chromium offers passkeys in autofill, so a sign-in waits on the email field from the start,
    // and asks for a new challenge every 4 minutes, before the server's 5-minute one expires.
    await page.clock.install();
    let challenges = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/auth/passkey/generate-authenticate-options") challenges += 1;
    });
    await page.goto("/login");
    await expect.poll(() => challenges).toBe(1);
    await page.clock.fastForward("04:01");
    await expect.poll(() => challenges).toBe(2);
    // A hidden tab doesn't replace the challenge another tab may be using; shown again, it asks.
    const setVisibility = (state: string) =>
      page.evaluate((value) => {
        Object.defineProperty(document, "visibilityState", { value, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await setVisibility("hidden");
    await page.clock.fastForward("04:01");
    await page.waitForTimeout(500);
    expect(challenges).toBe(2);
    await setVisibility("visible");
    await expect.poll(() => challenges).toBe(3);
    await expect(page.getByText("or", { exact: true })).toBeVisible();
    const button = page.getByRole("button", { name: "Sign in with a passkey" });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await blockingViolations(page)).toEqual([]);
    // Cancelling the browser's prompt says nothing: there's no passkey on this device to pick.
    await addAuthenticator(page);
    await page.reload();
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  });
});
