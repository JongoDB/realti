// Browser plugin unavailable; the approved repository Playwright lane owns execution.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes, memberships, participants, plans, ruleChecks, ruleStatusEvents, ruleStatusProjection, stateReadiness } from "../../lib/db/schema";
import { planCopy } from "../../lib/copy/plan";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { emptyIntake } from "../../lib/plans/model";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { appOrigin } from "./env.mjs";
import { planSnapshot } from "./seed-plan";
import { addUser, cookieFor } from "./seed-rest";
import { seedHousehold, type SessionCookie } from "./session";

const localTitle = "Local rule not on file: ask your title company.";
const asOf = new Date("2026-11-26T12:00:00Z");
const cspByPage = new WeakMap<Page, string[]>();

async function seedLocalRequirements() {
  const f = await seedHousehold();
  const people = await getDb().select().from(memberships).where(eq(memberships.searchId, f.searchId));
  const buyer = people.find(person => person.role === "buyer"), partner = people.find(person => person.role === "partner");
  if (!buyer || !partner) throw new Error("local_requirements_household_fixture_missing");
  // Domain imports keep their normal server-only boundary. This existing fixture
  // pattern uses a guarded react-server child, with no global module override.
  const code = `
    import { readFileSync } from 'node:fs';
    import pg from 'pg';
    import { importStatePack } from ${JSON.stringify(pathToFileURL(join(process.cwd(), "lib/state-rules/packs.ts")).href)};
    const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
    if (!target || !['127.0.0.1','localhost'].includes(target.hostname) || !process.env.E2E_DB_PORT || target.port !== process.env.E2E_DB_PORT)
      throw Error('local_fixture_database_required');
    const client = new pg.Client({ connectionString: target.href });
    await client.connect();
    try {
      const pack = JSON.parse(readFileSync(new URL(${JSON.stringify(pathToFileURL(join(process.cwd(), "data/state-packs/PA/3.json")).href)}), 'utf8'));
      if (pack.state !== 'PA' || pack.release !== 3 || pack.rules.some(rule => rule.status !== 'AI-drafted' || rule.reviewer !== null || rule.lastVerifiedAt !== null))
        throw Error('actual_unchecked_PA3_required');
      await importStatePack(pack, { apply: true, databaseUrl: target.href, importedBy: ${JSON.stringify(buyer.userId)}, connect: async () => client });
    } finally { await client.end(); }
  `;
  const fixtureEnv = localNodeEnv(process.env);
  for (const key of ["NODE_ENV", "FORCE_COLOR", "NO_COLOR"]) Reflect.deleteProperty(fixtureEnv, key);
  execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "--eval", code], {
    encoding: "utf8", env: fixtureEnv,
  });
  const address = { addressLine: "991 Fixture PA Lane", city: "Fixture postal city", state: "PA", zip: "15000" };
  await getDb().update(homes).set({ ...address, imageUrl: null, listingPhotoUrls: [], jurisdictionAddressKey: addressKey(address),
    jurisdictionState: "PA", stateFips: "42", countyFips: "42003", countyName: "Allegheny County",
    countySubdivisionGeoid: "4200399999", countySubdivisionName: "Fixture municipality",
    jurisdictionLookup: { ...newLookup(asOf.getTime()), status: "partial", placeStatus: "unavailable", resolvedAt: asOf.toISOString() },
  }).where(eq(homes.id, f.homeId));
  // Select a synthetic saved-home context as setup only; the actual browser's
  // Build action must create the Steps. No generated marker/check is seeded.
  const facts = { intake: { ...emptyIntake(), contextHomeId: f.homeId } };
  await getDb().insert(plans).values({ searchId: f.searchId, facts }).onConflictDoUpdate({ target: plans.searchId, set: { facts } });
  return { ...f, buyerId: buyer.userId, partnerId: partner.userId };
}

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function sharedRulesSnapshot() {
  const db = getDb();
  return { checks: await db.select().from(ruleChecks), statusEvents: await db.select().from(ruleStatusEvents),
    projection: await db.select().from(ruleStatusProjection), readiness: await db.select().from(stateReadiness) };
}
async function localStep(f: Awaited<ReturnType<typeof seedLocalRequirements>>) {
  const snapshot = await planSnapshot(f.searchId);
  const local = snapshot.steps.filter(step => step.title === localTitle);
  expect(local).toHaveLength(1);
  const origin = snapshot.origins.find(origin => origin.stepId === local[0].id);
  expect(origin).toMatchObject({ originKind: "gap", generatedFields: { askRole: "title" } });
  return { step: local[0], origin, snapshot };
}
async function build(page: Page, f: Awaited<ReturnType<typeof seedLocalRequirements>>) {
  await page.goto(`/s/${f.searchId}/plan`);
  await expect(page.getByRole("heading", { level: 1, name: planCopy.screenTitle, exact: true })).toBeVisible();
  const control = page.getByRole("button", { name: planCopy.buildPlan, exact: true });
  await control.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: planCopy.refreshPlan, exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: planCopy.planSaved })).toBeVisible();
  await expect(page.locator("#plan-heading")).toBeFocused();
  return localStep(f);
}
async function expectSharedReason(page: Page) {
  const card = page.locator("#steps li").filter({ has: page.getByRole("link", { name: localTitle, exact: true }) });
  await expect(card).toHaveCount(1);
  await expect(card.locator(":scope > p").first()).toHaveText("Some information is not on file. Ask your title company to confirm it before relying on this part of the Plan. Missing guidance: Excise tax; Recordation tax; Resale inspection/certificate; Transfer tax.");
  return card;
}

test.describe("docs/specs/state-pa.md and docs/specs/plan.md — RLT-43 local requirements", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    const csp: string[] = [];
    cspByPage.set(page, csp);
    await page.exposeFunction("rlt43RecordCsp", (value: string) => csp.push(value));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", event => {
        void (window as unknown as { rlt43RecordCsp(value: string): Promise<void> }).rlt43RecordCsp(`${event.effectiveDirective}:${event.blockedURI}`);
      });
    });
  });
  test.afterEach(async ({ page }) => {
    expect(cspByPage.get(page)).toEqual([]);
  });

  for (const width of [320, 1280]) {
    test(`partner builds one shared tax/resale Ask and Refresh is idempotent at ${width}px`, async ({ page, context }, info) => {
      const f = await seedLocalRequirements();
      await signIn(context, f.cookies.partner);
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const before = await sharedRulesSnapshot();
      const original = await build(page, f);
      expect(original.step).toMatchObject({ ownerRole: "buyer", assignedUserId: null, status: "todo", dueOn: null, periodDays: null });
      const card = await expectSharedReason(page);
      expect(original.step.reason).toContain("Transfer tax");
      expect(original.step.reason).toContain("Resale inspection/certificate");
      for (const iteration of [1, 2]) {
        const refresh = page.getByRole("button", { name: planCopy.refreshPlan, exact: true });
        await expect(refresh).not.toHaveAttribute("aria-busy", "true");
        await refresh.focus(); await page.keyboard.press("Enter");
        await expect(page.getByRole("status").filter({ hasText: planCopy.planSaved })).toBeVisible();
        await expect(page.locator("#plan-heading")).toBeFocused();
        expect((await localStep(f)).snapshot).toEqual(original.snapshot);
        await expectSharedReason(page);
        await page.screenshot({ path: info.outputPath(`pa-local-${width}-refresh-${iteration}.png`), fullPage: true });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await card.getByRole("link", { name: localTitle, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { level: 1, name: localTitle, exact: true })).toBeVisible();
      await expect(page.getByRole("main")).toContainText("Transfer tax");
      await expect(page.getByRole("main")).toContainText("Resale inspection/certificate");
      await expect(page.getByRole("main")).toContainText("Not on file");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: info.outputPath(`pa-local-detail-${width}.png`), fullPage: true });
      await page.setViewportSize({ width: 640, height: 900 });
      await page.evaluate(() => { document.body.style.zoom = "2"; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: info.outputPath(`pa-local-detail-${width}-zoom.png`), fullPage: true });
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: info.outputPath(`pa-local-detail-${width}-dark-zoom.png`), fullPage: true });
      await page.evaluate(() => { document.body.style.zoom = "1"; });
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole("link", { name: planCopy.backToPlan, exact: true }).click();
      await expectSharedReason(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: info.outputPath(`pa-local-plan-${width}-dark.png`), fullPage: true });
      expect(await sharedRulesSnapshot()).toEqual(before);
    });
  }

  test("partner completes local questions without title adoption or any RULES/readiness change", async ({ page, context }) => {
    const f = await seedLocalRequirements();
    await signIn(context, f.cookies.partner);
    const original = await build(page, f);
    const before = await sharedRulesSnapshot();
    expect((await getDb().select().from(participants)).filter(person => person.role === "title" || person.role === "attorney")).toEqual([]);
    await page.goto(`/s/${f.searchId}/plan/steps/${original.step.id}`);
    await page.getByRole("button", { name: "Mark done", exact: true }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").fill("Recorded our transfer-tax and resale questions for title.");
    await dialog.getByRole("button", { name: /^Mark done(?: myself)?$/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Status: Done", { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Resale inspection/certificate");
    const completed = await localStep(f);
    expect(completed.step).toMatchObject({ status: "done", ownerRole: "buyer", assignedUserId: null });
    expect(completed.step.completedByUserId).toBe(f.partnerId);
    expect(completed.origin).toEqual(original.origin);
    expect(await sharedRulesSnapshot()).toEqual(before);
    await page.goto(`/s/${f.searchId}/plan`);
    const refresh = page.getByRole("button", { name: planCopy.refreshPlan, exact: true });
    await refresh.focus(); await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: planCopy.planSaved })).toBeVisible();
    expect((await localStep(f)).step).toEqual(completed.step);
    expect(await sharedRulesSnapshot()).toEqual(before);
  });

  test("family and outsiders receive no household local-Ask payload or controls", async ({ page, context }) => {
    const f = await seedLocalRequirements();
    await signIn(context, f.cookies.buyer);
    const original = await build(page, f);
    const outsider = await addUser("Outside", "pa-local-outsider@example.invalid");
    const outsideCookie = await cookieFor(outsider);
    const before = await planSnapshot(f.searchId), shared = await sharedRulesSnapshot();
    for (const cookie of [f.cookies.family, outsideCookie]) {
      await signIn(context, cookie);
      for (const path of [`/s/${f.searchId}/plan`, `/s/${f.searchId}/plan/steps/${original.step.id}`]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: "Page not found", exact: true })).toBeVisible();
        await expect(page.getByRole("main")).not.toContainText(localTitle);
        await expect(page.getByRole("main")).not.toContainText("Missing guidance:");
        await expect(page.getByRole("button", { name: planCopy.buildPlan, exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: planCopy.refreshPlan, exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Mark done", exact: true })).toHaveCount(0);
      }
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await sharedRulesSnapshot()).toEqual(shared);
  });
});
