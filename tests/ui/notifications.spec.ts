import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { emailDispatches, mailAttempts, notificationPreferences, notificationUsers, searches } from "../../lib/db/schema";
import { signUnsubscribe } from "../../lib/notifications/unsubscribe";
import { seedBuyerSession } from "./session";

test.describe("docs/specs/notifications.md and docs/specs/ci-hardening.md · RLT-28", () => {
  test("a blank local provider key selects MemoryMailer and records successful metered sign-in", async ({ page }) => {
    await seedBuyerSession();
    await page.goto("/login");
    await page.getByLabel("Email").fill("buyer@example.com");
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
    const attempts = await getDb().select().from(mailAttempts);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ kind: "magic_link", outcome: "accepted", providerId: expect.any(String) });
    const dispatches = await getDb().select().from(emailDispatches);
    expect(dispatches).toHaveLength(1);
    expect(dispatches[0]).toMatchObject({ kind: "magic_link", email: "buyer@example.com" });
    // Explicit local configuration failures still refund their unused reservation:
    // tests/notifications/reservation-refunds.test.ts covers seven injected failures.
  });
  test("unsubscribe survives scanner GET/HEAD, is accessible at 320px and works by keyboard without JavaScript", async ({ browser }, testInfo) => {
    const seed = await seedBuyerSession(); const db = getDb();
    const [search] = await db.select().from(searches).where(eq(searches.id, seed.searchId));
    const [pref] = await db.insert(notificationPreferences).values({ searchId: seed.searchId, userId: search.ownerUserId,
      reminders: true, digest: true, copies: true, remindersEnabledAt: new Date(), digestEnabledAt: new Date(), reminderCopyVersion: 1, digestCopyVersion: 1 }).returning();
    const token = signUnsubscribe({ preferenceId: pref.id, kinds: "both", issuedAt: new Date() });
    const path = `/api/email/unsubscribe/${token}`;
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 740 } });
    const page = await context.newPage(); const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.name));
    try {
      expect((await context.request.head(path)).status()).toBe(200);
      const response = await page.goto(path);
      expect(response?.headers()["cache-control"]).toContain("no-store");
      await expect(page).toHaveTitle("Email preferences · Realti");
      await expect(page.getByRole("heading", { name: "Email preferences" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Stop these emails", exact: true })).toBeVisible();
      expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.id, pref.id)))[0].reminders).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("unsubscribe-mobile.png") });
      await testInfo.attach("unsubscribe mobile", { path: testInfo.outputPath("unsubscribe-mobile.png"), contentType: "image/png" });
      await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Stop all optional Realti email", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("body")).toContainText("Email preferences updated.");
      expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.id, pref.id)))[0]).toMatchObject({ reminders: false, digest: false, copies: false });
      expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, search.ownerUserId)))[0].stopAll).toBe(true);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
    const auditContext = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 1280, height: 800 } });
    const audit = await auditContext.newPage();
    try {
      await audit.goto(path);
      expect((await new AxeBuilder({ page: audit }).analyze()).violations).toEqual([]);
      await audit.setViewportSize({ width: 320, height: 740 });
      await audit.evaluate(() => { document.body.style.zoom = "2"; });
      expect(await audit.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally { await auditContext.close(); }
  });
  test("an unavailable row-bound link leads to authenticated global stop and resume without restoring consent", async ({ browser }, testInfo) => {
    const seed = await seedBuyerSession(); const db = getDb();
    const [search] = await db.select().from(searches).where(eq(searches.id, seed.searchId));
    const [pref] = await db.insert(notificationPreferences).values({ searchId: seed.searchId, userId: search.ownerUserId,
      reminders: true, digest: true, copies: true, remindersEnabledAt: new Date(), digestEnabledAt: new Date(), reminderCopyVersion: 1, digestCopyVersion: 1 }).returning();
    const token = signUnsubscribe({ preferenceId: pref.id, kinds: "both", issuedAt: new Date() });
    await db.delete(notificationPreferences).where(eq(notificationPreferences.id, pref.id));
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 740 } });
    const page = await context.newPage();
    try {
      await page.goto(`/api/email/unsubscribe/${token}`);
      await expect(page.locator("main")).toContainText("This email preference link is unavailable.");
      await page.getByRole("link", { name: "Email preferences", exact: true }).click();
      await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fnotifications$/);
      await context.addCookies([{ name: seed.cookieName, value: seed.cookieValue, url: testInfo.project.use.baseURL! }]);
      await page.goto("/notifications");
      await expect(page).toHaveTitle("Email preferences · Realti");
      await expect(page.getByRole("heading", { name: "Email preferences", exact: true })).toBeVisible();
      expect(await db.select().from(notificationUsers).where(eq(notificationUsers.userId, search.ownerUserId))).toEqual([]);
      await page.getByRole("button", { name: "Stop all optional Realti email", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status")).toHaveText("Email preferences updated.");
      expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, search.ownerUserId)))[0].stopAll).toBe(true);
      await page.getByRole("button", { name: "Resume optional email", exact: true }).click();
      await expect(page.getByRole("button", { name: "Stop all optional Realti email", exact: true })).toBeVisible();
      await expect(page.locator("main")).toContainText("Resuming does not restore subscriptions.");
      expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, search.ownerUserId)))[0].stopAll).toBe(false);
      expect(await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, search.ownerUserId))).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath("email-preferences-mobile.png") });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally { await context.close(); }
    const auditContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      await auditContext.addCookies([{ name: seed.cookieName, value: seed.cookieValue, url: testInfo.project.use.baseURL! }]);
      const audit = await auditContext.newPage();
      await audit.goto("/notifications");
      expect((await new AxeBuilder({ page: audit }).analyze()).violations).toEqual([]);
      await audit.setViewportSize({ width: 320, height: 740 });
      await audit.evaluate(() => { document.body.style.zoom = "2"; });
      expect(await audit.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally { await auditContext.close(); }
  });
});
