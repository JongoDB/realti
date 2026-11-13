import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { notificationPreferences, notificationUsers, searches } from "../../lib/db/schema";
import { signUnsubscribe } from "../../lib/notifications/unsubscribe";
import { seedBuyerSession } from "./session";

test.describe("docs/specs/notifications.md", () => {
  test("unsubscribe survives scanner GET/HEAD, is accessible at 320px and works by keyboard without JavaScript", async ({ browser }) => {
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
      await page.screenshot({ path: "/tmp/rlt118-unsubscribe-mobile.png" });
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
});
