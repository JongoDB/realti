import AxeBuilder from "@axe-core/playwright";
import { and, eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { deals, documentGrants, documents, memberships, notificationDigestItems, notificationPreferences, notificationRuntime, participants, planEvents, plans, searchChanges, steps, user } from "../../lib/db/schema";
import { digestCopy, notificationCopy, reminderCopy } from "../../lib/copy/notifications";
import { appOrigin } from "./env.mjs";
import { seedHousehold, sessionCookie } from "./session";

// Authoring only until the lead allocates the shared browser lane.
test.describe("docs/specs/notifications.md: explicit digest consent and What's new", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const target = window as typeof window & { digestCspViolations: string[] };
      target.digestCspViolations = [];
      document.addEventListener("securitypolicyviolation", event => target.digestCspViolations.push(event.violatedDirective));
    });
  });

  for (const width of [320, 1280]) test(`independent keyboard consent, repeated status, global stop and updates at ${width}px`, async ({ page, context }, info) => {
    const f = await seedHousehold(), db = getDb();
    await db.update(memberships).set({ createdAt: new Date("2020-01-01T00:00:00Z") }).where(eq(memberships.searchId, f.searchId));
    await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2020-01-01T00:00:00Z") })
      .onConflictDoUpdate({ target: notificationRuntime.id, set: { captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2020-01-01T00:00:00Z") } });
    // A current DB event: no derived local noon, due-date batch or week-edge assumption.
    await db.insert(searchChanges).values({ searchId: f.searchId, homeId: f.homeId, kind: "home.updated", originId: crypto.randomUUID(), captureGeneration: 1 });
    await context.addCookies([{ ...f.cookies.buyer, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/s/${f.searchId}/settings`);
    await page.getByRole("link", { name: digestCopy.title, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/notifications\\?searchId=${f.searchId}#updates$`));
    const digest = page.getByRole("checkbox", { name: digestCopy.control, exact: true });
    const reminders = page.getByRole("checkbox", { name: reminderCopy.control, exact: true });
    const copies = page.getByRole("checkbox", { name: reminderCopy.copies, exact: true });
    await expect(digest).not.toBeChecked(); await expect(reminders).not.toBeChecked(); await expect(copies).toBeDisabled();
    await expect(page.getByText(notificationCopy.digestConsent, { exact: true })).toBeVisible();
    await expect(page.getByText("Homes changed: 1", { exact: true })).toBeVisible();
    expect(await db.select().from(notificationDigestItems)).toEqual([]);
    const before = await db.select().from(planEvents);
    await digest.focus(); await page.keyboard.press("Space");
    await page.getByRole("button", { name: digestCopy.save, exact: true }).focus(); await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: digestCopy.saved })).toBeVisible();
    const [pref] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.searchId, f.searchId));
    expect(pref).toMatchObject({ digest: true, reminders: false, copies: false, digestCopyVersion: 1 });
    expect(pref.digestEnabledAt).toBeInstanceOf(Date); expect(pref.remindersEnabledAt).toBeNull();
    await page.evaluate(() => {
      const target = window as typeof window & { digestStatusNode: Element; digestStatusChanges: string[] };
      const region = document.querySelector('main form [role="status"]')!;
      target.digestStatusNode = region; target.digestStatusChanges = [];
      new MutationObserver(() => target.digestStatusChanges.push(region.textContent ?? "")).observe(region, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("button", { name: digestCopy.save, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: digestCopy.saved })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as typeof window & { digestStatusChanges: string[] }).digestStatusChanges))
      .toEqual(expect.arrayContaining(["", digestCopy.saved]));
    expect(await page.evaluate(() => (window as typeof window & { digestStatusNode: Element }).digestStatusNode === document.querySelector('main form [role="status"]'))).toBe(true);
    expect(await db.select().from(planEvents)).toEqual(before);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`digest-${width}.png`), fullPage: true });
    await page.evaluate(() => { document.body.style.zoom = "2"; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => { document.body.style.zoom = "1"; });
    await page.getByRole("button", { name: notificationCopy.stopAll, exact: true }).click();
    await expect(page.getByRole("button", { name: notificationCopy.resume, exact: true })).toBeVisible();
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.id, pref.id)))[0]).toMatchObject({ reminders: false, copies: false, digest: false });
    await page.getByRole("button", { name: notificationCopy.resume, exact: true }).click();
    await page.goto(`/notifications?searchId=${f.searchId}`); await expect(digest).not.toBeChecked();
    expect(await page.evaluate(() => (window as typeof window & { digestCspViolations: string[] }).digestCspViolations)).toEqual([]);
  });

  test("revoked access preserves attempted digest input and focuses the error without saving", async ({ page, context }) => {
    const f = await seedHousehold(), db = getDb();
    await context.addCookies([{ ...f.cookies.partner, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.goto(`/notifications?searchId=${f.searchId}`);
    await page.getByRole("checkbox", { name: digestCopy.control, exact: true }).check();
    await db.update(memberships).set({ removedAt: new Date() }).where(and(eq(memberships.searchId, f.searchId), eq(memberships.role, "partner")));
    await page.getByRole("button", { name: digestCopy.save, exact: true }).click();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toHaveText(notificationCopy.unavailable); await expect(alert).toBeFocused();
    await expect(page.getByRole("checkbox", { name: digestCopy.control, exact: true })).toBeChecked();
    for (const pref of await db.select().from(notificationPreferences)) expect(pref).toMatchObject({ digest: false, reminders: false, copies: false, digestEnabledAt: null });
    await page.reload(); await expect(page.getByRole("checkbox", { name: digestCopy.control, exact: true })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(reminderCopy.inaccessible);
    expect(await page.evaluate(() => (window as typeof window & { digestCspViolations: string[] }).digestCspViolations)).toEqual([]);
  });

  test("generic entry selects a scope; family and Deal-only views retain their guarded read-only boundaries", async ({ page, context }) => {
    const f = await seedHousehold(), db = getDb();
    const [plan] = await db.select().from(plans).where(eq(plans.searchId, f.searchId));
    const [step] = await db.insert(steps).values({ planId: plan.id, title: "PRIVATE-FAMILY-STEP-CANARY", reason: "Private", sourceKind: "manual", ownerRole: "buyer", domain: "general" }).returning();
    await context.addCookies([{ ...f.cookies.family, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.goto("/account");
    await page.getByRole("button", { name: /^Your account,/ }).click();
    await page.getByRole("menuitem", { name: digestCopy.title, exact: true }).click();
    await expect(page.getByRole("heading", { name: digestCopy.selectScope, exact: true })).toBeVisible();
    await expect(page.getByText("Lake Norman search", { exact: true })).toHaveCount(0);
    await page.getByLabel(digestCopy.chooseScope, { exact: true }).selectOption(f.searchId);
    await page.getByRole("button", { name: digestCopy.openUpdates, exact: true }).click();
    await expect(page.getByRole("checkbox", { name: digestCopy.control, exact: true })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: reminderCopy.control, exact: true })).toHaveCount(0);
    await expect(page.getByText(step.title, { exact: true })).toHaveCount(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => (window as typeof window & { digestCspViolations: string[] }).digestCspViolations)).toEqual([]);

    const [buyer] = await db.select().from(memberships).where(and(eq(memberships.searchId, f.searchId), eq(memberships.role, "buyer")));
    const [professional] = await db.insert(user).values({ id: crypto.randomUUID(), email: "digest-title@example.com", name: "Title professional", emailVerified: true, createdAt: new Date("2020-01-01T00:00:00Z"), updatedAt: new Date("2020-01-01T00:00:00Z") }).returning();
    const [deal] = await db.insert(deals).values({ planId: plan.id, status: "under_contract", effectiveOn: "2020-01-01", createdByUserId: buyer.userId,
      homeSnapshot: { addressLine: null, city: null, state: null, zip: null } }).returning();
    const [participant] = await db.insert(participants).values({ dealId: deal.id, userId: professional.id, role: "title", createdAt: new Date("2020-01-01T00:00:00Z") }).returning();
    const [document] = await db.insert(documents).values({ planId: plan.id, dealId: deal.id, uploadedByUserId: buyer.userId, type: "loan_estimate", title: "PRIVATE-DIGEST-DOCUMENT-TITLE" }).returning();
    const [assigned] = await db.insert(steps).values({ planId: plan.id, dealId: deal.id, title: "Review title date", reason: "PRIVATE-HOUSEHOLD-REASON", ownerRole: "title", assignedUserId: professional.id,
      domain: "general", sourceKind: "document", sourceDocumentId: document.id, sourceQuote: "PRIVATE-DIGEST-DOCUMENT-QUOTE", dueOn: "2030-01-01" }).returning();
    await db.insert(planEvents).values([
      { planId: plan.id, stepId: assigned.id, actorUserId: buyer.userId, actorRole: "buyer", event: "step.assignment_changed", createdAt: new Date("2020-01-02T00:00:00Z"),
        payload: { contextKey: `deal:${deal.id}`, semanticKey: "manual", newAssignment: { userId: professional.id, role: "title" } } },
      { planId: plan.id, stepId: assigned.id, actorUserId: buyer.userId, actorRole: "buyer", event: "step.date_changed", createdAt: new Date("2020-01-02T00:00:01Z"),
        payload: { contextKey: `deal:${deal.id}`, semanticKey: "manual", fields: ["dueOn"], newDate: assigned.dueOn, newDerivation: { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null } } },
    ]);
    await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2020-01-01T00:00:00Z") })
      .onConflictDoUpdate({ target: notificationRuntime.id, set: { captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2020-01-01T00:00:00Z") } });
    await db.insert(searchChanges).values({ searchId: f.searchId, stepId: assigned.id, kind: "step.created", originId: assigned.id, captureGeneration: 1 });
    const before = await db.select().from(planEvents);
    await context.clearCookies(); await context.addCookies([{ ...await sessionCookie(professional.id), url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    // The previous selected URL differs only by its fragment; force a document navigation after changing identity.
    await page.goto("about:blank");
    await page.goto(`/notifications?searchId=${f.searchId}#updates`);
    const updates = page.locator("#updates");
    await expect(page.getByRole("heading", { name: reminderCopy.dealTitle, exact: true })).toBeVisible();
    await expect(updates.getByRole("heading", { name: assigned.title, exact: true })).toBeVisible();
    await expect(updates).toContainText("January 1, 2030");
    await expect(updates).not.toContainText("PRIVATE-DIGEST-DOCUMENT-TITLE");
    await expect(updates).not.toContainText("PRIVATE-DIGEST-DOCUMENT-QUOTE");
    await expect(updates).not.toContainText("PRIVATE-HOUSEHOLD-REASON");
    await expect(updates.locator('a[href^="/s/"]')).toHaveCount(0);
    await expect(updates.getByRole("button")).toHaveCount(0);
    await db.insert(documentGrants).values({ documentId: document.id, participantId: participant.id, grantedByUserId: buyer.userId });
    await page.reload(); await expect(updates).toContainText("PRIVATE-DIGEST-DOCUMENT-TITLE"); await expect(updates).toContainText("PRIVATE-DIGEST-DOCUMENT-QUOTE");
    await expect(updates).not.toContainText("Lake Norman search");
    expect(await db.select().from(planEvents)).toEqual(before);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => (window as typeof window & { digestCspViolations: string[] }).digestCspViolations)).toEqual([]);
  });
});
