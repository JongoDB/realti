import { createHash, randomUUID } from "node:crypto";
import { createRateLimitKey } from "@better-auth/core/utils/ip";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { and, eq, sql } from "drizzle-orm";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { getDb } from "../../lib/db/client";
import { emailDispatches, homes, invitations, requestLimitEvents, user, verification } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createLimitStore } from "../../lib/rate-limits";
import { createSearch } from "../../lib/searches/create-search";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { captureCspViolations } from "./csp-violations";
import { appOrigin, authSecret, databaseUrl } from "./env.mjs";
import { housePicture } from "./pictures";
import { ageSession } from "./seed-account";
import { homeById, homesIn, seedListedHome } from "./seed-add";
import { seedBuyerSession, seedSignInCode } from "./session";

const listingRate = /^You’ve reached your listing-read limit\. Try again in [1-9]\d* minutes?, or add the home’s facts yourself\.$/;
const authRate = /^Too many sign-in attempts\. Try again in [1-9]\d* minutes?\.$/;
const unavailable = "We couldn’t check the limit. Try again in a few minutes.";
const ip = "192.0.2.41";

// These mutations use only the socket shared with the guarded E2E Next child.
// Never accept an ambient application URL or deployed environment as a fixture.
function fixtureDb() {
  expect(process.env.VERCEL_ENV).toBeUndefined();
  expect(process.env.VERCEL).toBeUndefined();
  expect(process.env.E2E).toBe("1");
  expect(process.env.DATABASE_URL).toBe(databaseUrl);
  expect(new URL(databaseUrl).hostname).toBe("127.0.0.1");
  return getDb();
}

async function listingEvents(actor: string) {
  return fixtureDb().select().from(requestLimitEvents)
    .where(and(eq(requestLimitEvents.scope, "listing_read"), eq(requestLimitEvents.subjectKey, actor)))
    .orderBy(requestLimitEvents.id);
}

async function seedListingEvents(actor: string, count: number) {
  await fixtureDb().delete(requestLimitEvents).where(eq(requestLimitEvents.scope, "listing_read"));
  if (count) await fixtureDb().insert(requestLimitEvents).values(Array.from({ length: count }, () => ({
    id: randomUUID(), scope: "listing_read", subjectKey: actor, createdAt: sql`clock_timestamp() - interval '5 minutes'`,
  })));
}

async function exhaustEmailRequests(email: string) {
  const store = createLimitStore(fixtureDb(), authSecret);
  for (let n = 0; n < 11; n++) if (!(await store.reserve("magic_link_request", email)).allowed) return;
  throw new Error("email request fixture did not reach its specified ten-request cap");
}

async function capDeliveries(email: string) {
  await fixtureDb().delete(emailDispatches).where(eq(emailDispatches.email, email.toLowerCase()));
  await fixtureDb().insert(emailDispatches).values(Array.from({ length: 5 }, () => ({
    kind: "magic_link", email: email.toLowerCase(), createdAt: sql`clock_timestamp() - interval '5 minutes'`,
  })));
}

async function signedIn(context: BrowserContext, seed: Awaited<ReturnType<typeof seedBuyerSession>>) {
  await context.addCookies([{ name: seed.cookieName, value: seed.cookieValue,
    domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
}

async function openAdd(page: Page, searchId: string) {
  await page.goto(`/s/${searchId}/homes/new`);
  await expect(page.getByRole("button", { name: "Paste", exact: true })).toBeVisible();
}

async function setFact(page: Page, row: string, field: string, value: string) {
  await page.getByRole("region", { name: "Check the facts" }).getByRole("button", { name: new RegExp(`^${row}\\b`) }).click();
  await page.getByLabel(field, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

async function addHome(page: Page, searchId: string) {
  await page.getByRole("button", { name: "Add home", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${searchId}/homes/[0-9a-f-]{36}$`));
  return homeById(new URL(page.url()).pathname.split("/").at(-1)!);
}

test.describe("docs/specs/ci-hardening.md · RLT-30 production limits and preserved input", () => {
  let buyer: Awaited<ReturnType<typeof seedBuyerSession>>;
  let actor: string;
  let violations: Awaited<ReturnType<typeof captureCspViolations>> = [];
  let outbound: string[] = [];

  test.beforeEach(async ({ context, page }) => {
    expect(process.env.E2E_NEXT, "these proofs require the production next start lane").toBe("start");
    expect(process.env.E2E_AUTH_LIMITS, "the production lane must enable the real HTTP limiter").toBe("on");
    expect(process.env.NODE_ENV, "session fixtures must use production cookie names").toBe("production");
    fixtureDb();
    buyer = await seedBuyerSession();
    const [person] = await fixtureDb().select({ id: user.id }).from(user).where(eq(user.email, "buyer@example.com"));
    actor = person!.id;
    await context.setExtraHTTPHeaders({ "x-realti-test-ip": ip });
    violations = await captureCspViolations(context);
    outbound = [];
    await page.route("**/*", async route => {
      const url = route.request().url();
      if (new URL(url).origin === appOrigin) return route.continue();
      const picture = housePicture(url);
      if (route.request().resourceType() === "image" && picture) {
        return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
      }
      outbound.push(url);
      return route.abort();
    });
  });

  test.afterEach(() => {
    expect(outbound, "the browser only loads recorded local fixtures").toEqual([]);
    expect(violations, "limit screens and their interactions preserve production CSP").toEqual([]);
  });

  test("one preview costs one unit through save, and a second search shares the hourly cap while manual facts remain usable", async ({ context, page }) => {
    await signedIn(context, buyer);
    await seedListingEvents(actor, 29);
    await openAdd(page, buyer.searchId);
    await page.getByLabel("Listing link").fill(e2eListings.read);
    await expect(page.getByText("Read from Zillow. Check the facts below.")).toBeVisible();
    const admitted = await listingEvents(actor);
    expect(admitted).toHaveLength(30);
    expect(await addHome(page, buyer.searchId)).toMatchObject({ priceCents: 43_990_000, listingPhotoUrls: [...e2eListings.readPhotos] });
    expect(await listingEvents(actor), "saving an existing preview reserves no additional listing read").toEqual(admitted);

    const second = await createSearch(actor, "Same member, second search");
    if (!second.ok) throw new Error(second.code);
    await openAdd(page, second.searchId);
    await page.getByRole("button", { name: "Enter facts by hand" }).click();
    await setFact(page, "Address", "Street address", "12 Manual Facts Lane");
    await setFact(page, "Price", "Price", "321000");
    await page.getByLabel("Listing link").fill(e2eListings.second);
    await expect(page.getByText(listingRate)).toBeVisible();
    await expect(page.getByLabel("Listing link")).toHaveValue(e2eListings.second);
    await expect(page.getByRole("region", { name: "Check the facts" })).toContainText("12 Manual Facts Lane");
    await expect(page.getByRole("region", { name: "Check the facts" })).toContainText("$321,000");
    expect(await addHome(page, second.searchId)).toMatchObject({ sourceUrl: e2eListings.second, addressLine: "12 Manual Facts Lane", priceCents: 32_100_000, listingPhotoUrls: null });
    expect(await listingEvents(actor), "refusal and manual save never extend the quota").toEqual(admitted);
  });

  test("a capped re-read keeps the link, household facts and existing gallery through Save home", async ({ context, page }) => {
    const homeId = await seedListedHome(buyer.searchId, e2eListings.read, e2eListings.readImage);
    const original = await homeById(homeId);
    await seedListingEvents(actor, 30);
    const admitted = await listingEvents(actor);
    await signedIn(context, buyer);
    await page.goto(`/s/${buyer.searchId}/homes/${homeId}/edit`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Read this listing again" }).click();
    await expect(page.getByText(listingRate)).toBeVisible();
    await expect(page.getByRole("region", { name: "Check the facts" })).toContainText("$450,000");
    await page.getByRole("button", { name: "Save home", exact: true }).click();
    await expect(page).toHaveURL(`${appOrigin}/s/${buyer.searchId}/homes/${homeId}`);
    const saved = await homeById(homeId);
    for (const field of ["sourceUrl", "addressLine", "priceCents", "beds", "summary", "imageUrl", "listingPhotoUrls"] as const) {
      expect(saved?.[field], field).toEqual(original?.[field]);
    }
    expect(await listingEvents(actor)).toEqual(admitted);
  });

  test("a partial bulk import preserves the admitted home and saves remaining links with one quota explanation", async ({ context, page }) => {
    await seedListingEvents(actor, 29);
    await signedIn(context, buyer);
    await openAdd(page, buyer.searchId);
    await page.getByRole("button", { name: "Paste a list of links" }).click();
    const sheet = page.getByRole("dialog", { name: "Add several homes" });
    await sheet.getByLabel("Paste listing links").fill([e2eListings.read, e2eListings.second, e2eListings.blocked].join("\n"));
    await sheet.getByRole("button", { name: "Add these homes" }).click();
    await page.waitForURL(url => url.pathname === `/s/${buyer.searchId}`);
    const notice = page.getByRole("status").filter({ hasText: /^3 added\. 0 already saved\./ });
    await expect(notice).toHaveText(/^3 added\. 0 already saved\. 2 from the link\. 0 skipped\. You’ve reached your listing-read limit\. Try again in [1-9]\d* minutes?, or add the home’s facts yourself\.$/);
    await expect(notice).not.toContainText("The listing site did not return the page");
    const rows = await homesIn(buyer.searchId);
    expect(rows.find(row => row.sourceUrl === e2eListings.read)).toMatchObject({ priceCents: 43_990_000, listingPhotoUrls: [...e2eListings.readPhotos] });
    expect(rows.find(row => row.sourceUrl === e2eListings.second)).toMatchObject({ addressLine: "42 Saddle Creek Ln", priceCents: null, listingPhotoUrls: null });
    expect(rows.find(row => row.sourceUrl === e2eListings.blocked)).toMatchObject({ addressLine: "220 Ketner Farm Rd", listingPhotoUrls: null });
    expect(await listingEvents(actor)).toHaveLength(30);
  });

  test("a partial photo run counts only actual attempts and leaves the denied candidate unchanged", async ({ context, page }) => {
    const first = await saveHome(actor, buyer.searchId, { url: e2eListings.read, facts: { priceCents: 12_300_000 } });
    const second = await saveHome(actor, buyer.searchId, { url: e2eListings.second, facts: { priceCents: 23_400_000 } });
    if (!first.ok || !second.ok) throw new Error("photo candidates were not saved");
    await fixtureDb().update(homes).set({ createdAt: new Date(Date.now() + 1000) }).where(eq(homes.id, first.homeId));
    const deniedBefore = await homeById(second.homeId);
    await seedListingEvents(actor, 29);
    await signedIn(context, buyer);
    await page.goto(`/s/${buyer.searchId}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Get listing photos" }).click();
    await expect(page.getByText(/^Found photos for 1 home\. You’ve reached your listing-read limit\. Try again in [1-9]\d* minutes?, or add the home’s facts yourself\.$/)).toBeVisible();
    expect(await homeById(first.homeId)).toMatchObject({ priceCents: 12_300_000, imageUrl: e2eListings.readImage, listingPhotoUrls: [...e2eListings.readPhotos] });
    expect(await homeById(second.homeId)).toEqual(deniedBefore);
    expect(await listingEvents(actor)).toHaveLength(30);
  });

  test("unavailable persistent storage fails closed for listing/auth attempts while manual saving stays usable", async ({ context, page }) => {
    await signedIn(context, buyer);
    await openAdd(page, buyer.searchId);
    await page.getByRole("button", { name: "Enter facts by hand" }).click();
    await setFact(page, "Address", "Street address", "34 Available Manual Lane");
    await fixtureDb().execute(sql`alter table request_limit_events rename to rlt30_events_unavailable`);
    try {
      await page.getByLabel("Listing link").fill(e2eListings.read);
      await expect(page.getByText(unavailable, { exact: true })).toBeVisible();
      await expect(page.getByLabel("Listing link")).toHaveValue(e2eListings.read);
      const response = await context.request.post("/api/auth/sign-in/magic-link", {
        headers: { origin: appOrigin, "x-realti-test-ip": "192.0.2.42" }, data: { email: "storage-canary@example.com" },
      });
      expect(response.status()).toBe(503);
      expect(await response.json()).toMatchObject({ code: "limit_unavailable", message: unavailable });
      expect(await addHome(page, buyer.searchId)).toMatchObject({ addressLine: "34 Available Manual Lane", listingPhotoUrls: null });
    } finally {
      await fixtureDb().execute(sql`alter table rlt30_events_unavailable rename to request_limit_events`);
    }
    expect(await listingEvents(actor)).toEqual([]);
  });

  test("production HTTP budgets return Retry-After and safe verification HTML without consuming the rejected token", async ({ context, page }) => {
    const store = createLimitStore(fixtureDb(), authSecret);
    for (let n = 0; n < 99; n++) expect((await store.consume(createRateLimitKey(ip, "/get-session"), { max: 100, window: 60 })).allowed).toBe(true);
    expect((await context.request.get("/api/auth/get-session")).status()).toBe(200);
    const limited = await context.request.get("/api/auth/get-session");
    expect(limited.status()).toBe(429);
    expect(limited.headers()["retry-after"]).toMatch(/^[1-9]\d*$/);
    expect(limited.headers()["retry-after"]).toBe(limited.headers()["x-retry-after"]);
    const limitedBody = await limited.json();
    expect(limitedBody).toMatchObject({ code: "auth_rate", retryAfter: Number(limited.headers()["retry-after"]) });
    expect(limitedBody.message).toMatch(authRate);

    const senderIp = "192.0.2.43";
    for (let n = 0; n < 9; n++) expect((await store.consume(createRateLimitKey(senderIp, "/sign-in/magic-link"), { max: 10, window: 3600 })).allowed).toBe(true);
    const send = (email: string) => context.request.post("/api/auth/sign-in/magic-link", { headers: { origin: appOrigin, "x-realti-test-ip": senderIp }, data: { email } });
    expect((await send("http-ten@example.com")).status()).toBe(200);
    const refusedSend = await send("http-eleven@example.com");
    expect(refusedSend.status()).toBe(429);
    expect(refusedSend.headers()["retry-after"]).toMatch(/^[1-9]\d*$/);
    expect(await refusedSend.json()).toMatchObject({ code: "auth_rate" });

    const token = `token-canary-${randomUUID()}`;
    const email = "link-canary@example.com";
    const callback = `/s/${buyer.searchId}?private=callback-canary`;
    const identifier = `magic-link:${createHash("sha256").update(token).digest("base64url")}`;
    const now = new Date();
    await fixtureDb().insert(verification).values({ id: randomUUID(), identifier,
      value: JSON.stringify({ type: "magic-link", email }), createdAt: now, updatedAt: now, expiresAt: new Date(Date.now() + 900_000) });
    const verifyIp = "192.0.2.44";
    for (let n = 0; n < 19; n++) expect((await store.consume(createRateLimitKey(verifyIp, "/magic-link/verify"), { max: 20, window: 600 })).allowed).toBe(true);
    const twentieth = await context.request.get("/api/auth/magic-link/verify?token=invalid", { headers: { "x-realti-test-ip": verifyIp }, maxRedirects: 0 });
    expect(twentieth.status()).toBe(302);
    await context.setExtraHTTPHeaders({ "x-realti-test-ip": verifyIp });
    const link = `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: callback, email })}`;
    const denied = await page.goto(link);
    expect(denied?.status()).toBe(429);
    expect(denied?.headers()["content-type"]).toContain("text/html");
    expect(denied?.headers()["retry-after"]).toMatch(/^[1-9]\d*$/);
    expect(denied?.headers()["retry-after"]).toBe(denied?.headers()["x-retry-after"]);
    await expect(page.getByText(authRate)).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
    const document = await denied!.text();
    for (const canary of [token, email, "callback-canary"]) expect(document).not.toContain(canary);
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, identifier))).toHaveLength(1);
    const accepted = await context.request.get(link, { headers: { "x-realti-test-ip": "192.0.2.45" }, maxRedirects: 0 });
    expect(accepted.status()).toBe(302);
    expect(accepted.headers()["set-cookie"]).toContain("session_token=");
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, identifier))).toHaveLength(0);
  });

  test("login preserves input on the request gate while the delivery cap keeps the silent Check email and resend success path", async ({ page }) => {
    const typed = "Typed.Request+canary@example.com";
    await exhaustEmailRequests(typed);
    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email", { exact: true }).fill(typed);
    const submit = page.getByRole("button", { name: "Email me a sign-in link" });
    await submit.click();
    await expect(page.getByText(authRate)).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(typed);
    await expect(submit).not.toHaveAttribute("aria-busy", "true");
    const delivery = "Typed.Delivery+canary@example.com";
    await capDeliveries(delivery);
    await page.getByLabel("Email", { exact: true }).fill(delivery);
    const cappedSend = page.waitForResponse(response => response.request().method() === "POST" && response.request().headers()["next-action"] !== undefined);
    await submit.click();
    expect((await cappedSend).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Check your email", exact: true })).toBeVisible();
    await expect(page.getByText(`We sent a sign-in link and a code to ${delivery.toLowerCase()}.`, { exact: true })).toBeVisible();
    await expect(page.getByText(authRate)).toHaveCount(0);
    await expect(page.getByText(/You’ve requested five sign-in emails/)).toHaveCount(0);
    await seedSignInCode(delivery.toLowerCase(), "482913");
    await page.getByLabel("Code", { exact: true }).fill("482");
    const codeIdentifier = `sign-in-otp-${delivery.toLowerCase()}`;
    const codes = await fixtureDb().select().from(verification).where(eq(verification.identifier, codeIdentifier));
    const resend = page.getByRole("button", { name: "Send a new email" });
    await resend.click();
    await expect(page.getByText("Sent a new email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Code", { exact: true })).toHaveValue("");
    await expect(page.getByText(authRate)).toHaveCount(0);
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, codeIdentifier))).toEqual(codes);

    // The request gate is still explicit; a refused resend keeps the typed code.
    await exhaustEmailRequests(delivery);
    await page.getByLabel("Code", { exact: true }).fill("482");
    await resend.click();
    await expect(page.getByText(authRate)).toBeVisible();
    await expect(page.getByLabel("Code", { exact: true })).toHaveValue("482");
    await expect(resend).not.toHaveAttribute("aria-busy", "true");
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, codeIdentifier))).toEqual(codes);
  });

  test("invite request refusal stays on its screen and account confirmation distinguishes silent delivery caps from request refusals", async ({ context, page }) => {
    const token = "a".repeat(64);
    const email = "invited-limit@example.com";
    await fixtureDb().insert(invitations).values({ searchId: buyer.searchId, email, role: "partner", invitedByUserId: actor,
      tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000) });
    await exhaustEmailRequests(email);
    await page.goto(`/invite/${token}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("alert").filter({ hasText: authRate })).toBeVisible();
    await expect(page).toHaveURL(`${appOrigin}/invite/${token}`);
    await expect(page.getByLabel("Invited email")).toHaveValue(email);

    await ageSession({ name: buyer.cookieName, value: buyer.cookieValue }, 25 * 60 * 60 * 1000);
    await signedIn(context, buyer);
    await page.goto("/account");
    await page.waitForLoadState("networkidle");
    const passkeys = page.getByRole("region", { name: "Passkeys", exact: true });
    await expect(passkeys.getByRole("heading", { name: "Confirm it's you", exact: true })).toBeVisible();
    const resend = passkeys.getByRole("button", { name: "Email me a code" });
    await resend.click();
    await expect(passkeys.getByLabel("Code", { exact: true })).toBeVisible();
    await seedSignInCode("buyer@example.com", "482913");
    await passkeys.getByLabel("Code", { exact: true }).fill("482");
    await capDeliveries("buyer@example.com");
    const codes = await fixtureDb().select().from(verification).where(eq(verification.identifier, "sign-in-otp-buyer@example.com"));
    await resend.click();
    await expect(passkeys.getByLabel("Code", { exact: true })).toHaveValue("");
    await expect(page.getByText(authRate)).toHaveCount(0);
    await expect(page.getByText(/You’ve requested five sign-in emails/)).toHaveCount(0);
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, "sign-in-otp-buyer@example.com"))).toEqual(codes);

    await exhaustEmailRequests("buyer@example.com");
    await passkeys.getByLabel("Code", { exact: true }).fill("482");
    await resend.click();
    await expect(page.getByText(authRate)).toBeVisible();
    await expect(passkeys.getByLabel("Code", { exact: true })).toHaveValue("482");
    await expect(page).toHaveURL(`${appOrigin}/account`);
    await expect(resend).not.toHaveAttribute("aria-busy", "true");
    expect(await fixtureDb().select().from(verification).where(eq(verification.identifier, "sign-in-otp-buyer@example.com"))).toEqual(codes);
  });
});
