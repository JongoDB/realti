import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { planCopy, completionCopy } from "../../lib/copy/plan";
import { dataRightsCopy } from "../../lib/copy/data-rights";
import { appOrigin } from "./env.mjs";
import { planSnapshot } from "./seed-plan";
import {
  addLongLayoutStep, driftLayoutSource, fencePlanLayout, layoutHistoryNote, planPath, removeLayoutMembership,
  reviseLayoutStep, seedPlanLayout, stepPath, type PlanLayoutFixture,
} from "./seed-plan-layout";
import type { SessionCookie } from "./session";

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function localRequestsOnly(page: Page) {
  await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
}
async function showPlan(page: Page, fixture: PlanLayoutFixture) {
  await page.goto(planPath(fixture));
  await expect(page.getByRole("heading", { level: 1, name: planCopy.screenTitle, exact: true })).toBeVisible();
}
async function denied(page: Page, path: string, fixture: PlanLayoutFixture) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found", exact: true })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByText(fixture.professional.title, { exact: true })).toHaveCount(0);
  await expect(main.getByText(layoutHistoryNote, { exact: true })).toHaveCount(0);
  await expect(main.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
  await expect(main.getByText(/^(Completed|Earlier work) \(\d+\)$/)).toHaveCount(0);
}

test.describe("docs/specs/plan.md — actual Plan layout and navigation (RLT-45c)", () => {
  test.beforeEach(async ({ page }) => { await localRequestsOnly(page); });

  for (const width of [390, 1280]) {
    test(`Plan, Step detail and another-home preview pass axe at ${width}px without writes`, async ({ page, context }, info) => {
      const f = await seedPlanLayout();
      await signIn(context, f.cookies.buyer);
      await page.setViewportSize({ width, height: 900 });
      const before = await planSnapshot(f.searchId);
      for (const [mode, path] of [
        ["stored", planPath(f)],
        ["detail", stepPath(f, f.professional.id)],
        ["preview", `${planPath(f)}?homeId=${f.other.id}`],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        if (mode === "preview") {
          await expect(page.getByText(planCopy.previewFor(f.other.addressLine!), { exact: true })).toBeVisible();
          await page.getByRole("main").locator("details").first().locator("summary").click();
          await expect(page.getByRole("main").getByRole("button", { name: planCopy.useHome, exact: true })).toBeEnabled();
          await expect(page.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
        }
        if (mode === "detail") {
          await expect(page.getByRole("link", { name: planCopy.backToPlan, exact: true })).toHaveAttribute("href", `${planPath(f)}#steps`);
          if (width === 390) await expect(page.locator('[data-slot="tab-bar"]')).toHaveCount(0);
        }
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`plan-${mode}-${width}.png`), fullPage: true });
      }
      expect(await planSnapshot(f.searchId)).toEqual(before);
    });
  }

  test("shows search identity, coverage before Next up, and sourced as-of on stored rows", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.buyer);
    await page.setViewportSize({ width: 390, height: 844 });
    await showPlan(page, f);
    const main = page.getByRole("main");
    await expect.soft(main.getByText("Plan test search", { exact: true })).toBeVisible();
    const coverage = main.locator(":scope > p").filter({ hasText: planCopy.noLocation });
    await expect(coverage).toBeVisible();
    expect.soft(await coverage.evaluate(element => {
      const next = document.getElementById("next-up");
      return !!next && !!(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    const row = page.locator(`[id="step-${f.professional.id}"]`);
    await expect.soft(row.getByText(planCopy.inputAsOf, { exact: false })).toBeVisible();
    await expect.soft(row.locator("time").first()).toHaveAttribute("datetime", f.professional.origin.generatedFields.asOf);
  });

  test("partner completes professional work through the real detail route and retains history after reload", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.partner);
    await showPlan(page, f);
    await expect(page.getByRole("button", { name: planCopy.refreshPlan, exact: true })).toBeEnabled();
    await page.goto(stepPath(f, f.professional.id));
    const mark = page.getByRole("button", { name: "Mark done", exact: true });
    await mark.focus(); await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: completionCopy.warning("Lender"), exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(completionCopy.note, { exact: true }).fill("Called our lender and discussed this checklist item.");
    await dialog.getByRole("button", { name: "Mark done myself", exact: true }).click();
    await expect(page.getByRole("button", { name: "Reopen step", exact: true })).toBeFocused();
    await page.reload();
    await expect(page.getByText("Status: Done", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Step history" }).getByText("Called our lender and discussed this checklist item.", { exact: true })).toBeVisible();
    const saved = await planSnapshot(f.searchId);
    expect(saved.steps.find(row => row.id === f.professional.id)?.completedByUserId).toBe(f.users.partner);
    expect(saved.events.filter(row => row.stepId === f.professional.id && row.event === "step.completed")).toHaveLength(1);
    await page.goto(stepPath(f, f.completed.id, "completed"));
    await expect(page.getByRole("region", { name: "Step history" }).getByText(layoutHistoryNote, { exact: true })).toBeVisible();
    await page.getByRole("link", { name: planCopy.backToPlan, exact: true }).click();
    await expect(page).toHaveURL(`${appOrigin}${planPath(f)}#completed`);
  });

  test("active agent sees only an ID-free read-only preview and cannot open a stored Step", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.realtor);
    const before = await planSnapshot(f.searchId);
    await showPlan(page, f);
    await expect(page.getByText(planCopy.householdRefresh, { exact: false })).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
    await expect(page.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Step history" })).toHaveCount(0);
    const html = await page.content();
    for (const step of before.steps) expect(html).not.toContain(step.id);
    expect(html).not.toContain(layoutHistoryNote);
    await denied(page, stepPath(f, f.professional.id), f);
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });

  test("family gets no Plan navigation, payload or counts on either route", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.family);
    await page.goto(`/s/${f.searchId}`);
    await expect(page.getByRole("navigation", { name: "Search sections" }).getByRole("link", { name: "Plan", exact: true })).toHaveCount(0);
    const before = await planSnapshot(f.searchId);
    await denied(page, planPath(f), f);
    await denied(page, stepPath(f, f.completed.id, "completed"), f);
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });

  test("another household and a removed partner get no Plan payload or counts", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await removeLayoutMembership(f);
    const before = await planSnapshot(f.searchId);
    for (const cookie of [f.cookies.outsider, f.cookies.partner]) {
      await signIn(context, cookie);
      await denied(page, planPath(f), f);
      await denied(page, stepPath(f, f.professional.id), f);
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });

  test("an existing deletion fence blocks both routes with deletion flags off", async ({ page, context }) => {
    test.skip(process.env.TRUST_DELETION_ENABLED === "true" || process.env.TRUST_CLEANUP_ENABLED === "true", "This case proves existing fences with both deletion flags disabled.");
    const f = await seedPlanLayout();
    await fencePlanLayout(f);
    await signIn(context, f.cookies.partner);
    const before = await planSnapshot(f.searchId);
    for (const path of [planPath(f), stepPath(f, f.professional.id)]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: dataRightsCopy.scheduledTitle, exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: planCopy.screenTitle, exact: true })).toHaveCount(0);
      await expect(page.getByText("Plan test search", { exact: true })).toHaveCount(0);
      await expect(page.getByText(f.professional.title, { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Mark done", exact: true })).toHaveCount(0);
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });

  test("Remove from Plan cancels without writes then retains the Step as read-only Earlier work", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.buyer);
    await page.goto(stepPath(f, f.professional.id));
    const before = await planSnapshot(f.searchId);
    const trigger = page.getByRole("button", { name: planCopy.remove, exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: planCopy.remove, exact: true });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(await planSnapshot(f.searchId)).toEqual(before);
    await trigger.click();
    await dialog.getByRole("button", { name: planCopy.remove, exact: true }).click();
    await expect(page.getByText(completionCopy.readOnly, { exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByRole("heading", { level: 1, name: f.professional.title, exact: true })).toBeFocused();
    await expect(trigger).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(Mark done|Start step|Reopen step|Confirm date)$/ })).toHaveCount(0);
    const after = await planSnapshot(f.searchId);
    expect(after.steps.find(row => row.id === f.professional.id)).toEqual(before.steps.find(row => row.id === f.professional.id));
    expect(after.origins.find(row => row.stepId === f.professional.id)?.dismissedAt).not.toBeNull();
    await showPlan(page, f);
    await page.locator("#earlier > summary").click();
    await expect(page.locator("#earlier").getByRole("link", { name: f.professional.title, exact: true })).toBeVisible();
    await expect(page.locator("#steps").getByRole("link", { name: f.professional.title, exact: true })).toHaveCount(0);
    await page.goto(stepPath(f, f.earlier.id, "earlier"));
    await expect(page.getByText(completionCopy.readOnly, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: planCopy.remove, exact: true })).toHaveCount(0);
  });

  test("a stale completion keeps the note and focuses the error on the real detail route", async ({ page, context }) => {
    const f = await seedPlanLayout();
    await signIn(context, f.cookies.partner);
    await page.goto(stepPath(f, f.professional.id));
    await page.getByRole("button", { name: "Mark done", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(completionCopy.note, { exact: true }).fill("Keep my work after the checklist changes.");
    await reviseLayoutStep(f.professional.id, "Updated checklist while completion was open");
    const before = await planSnapshot(f.searchId);
    await dialog.getByRole("button", { name: "Mark done myself", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText(completionCopy.stale);
    await expect(dialog.getByRole("alert")).toBeFocused();
    await expect(dialog.getByLabel(completionCopy.note, { exact: true })).toHaveValue("Keep my work after the checklist changes.");
    expect(await planSnapshot(f.searchId)).toEqual(before);
  });

  test("Plan, detail and preview wrap at 320px and 200% zoom with keyboard controls in view", async ({ page, context }, info) => {
    const f = await seedPlanLayout();
    const longStep = await addLongLayoutStep(f);
    await signIn(context, f.cookies.buyer);
    for (const [width, zoom] of [[320, "1"], [640, "2"]] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const [mode, path] of [["stored", planPath(f)], ["detail", stepPath(f, longStep)], ["preview", `${planPath(f)}?homeId=${f.other.id}`]] as const) {
        await page.goto(path);
        // Scale the root too: its scroll padding must grow with the fixed phone dock.
        await page.evaluate(value => { document.documentElement.style.zoom = value; }, zoom);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        const control = mode === "detail" ? page.getByRole("button", { name: "Mark done", exact: true }) : page.getByRole("button", { name: mode === "stored" ? planCopy.refreshPlan : planCopy.useHome, exact: true });
        await control.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(control).toBeFocused();
        await expect(control).toBeInViewport();
        const geometry = await page.evaluate(() => ({
          fits: document.documentElement.scrollWidth <= innerWidth,
          viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          rootZoom: getComputedStyle(document.documentElement).zoom, bodyZoom: getComputedStyle(document.body).zoom,
          rootScrollPaddingBottom: getComputedStyle(document.documentElement).scrollPaddingBottom,
          overflowing: [...document.querySelectorAll("*")].flatMap(element => {
            const rect = element.getBoundingClientRect();
            return rect.width && (rect.right > innerWidth + 1 || element.scrollWidth > element.clientWidth + 1) ? [{ tag: element.tagName, text: element.textContent?.slice(0, 100), right: rect.right, width: rect.width, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, overflow: getComputedStyle(element).overflowX }] : [];
          }).slice(0, 12),
        }));
        expect(geometry, JSON.stringify({ mode, width, zoom, ...geometry })).toMatchObject({ fits: true });
        const focusGeometry = await control.evaluate(element => {
          const box = element.getBoundingClientRect(), dock = document.querySelector('[data-slot="tab-bar"]')?.getBoundingClientRect();
          return { clear: box.top >= 0 && box.bottom <= (dock?.height ? dock.top : innerHeight),
            top: box.top, bottom: box.bottom, width: box.width, height: box.height, viewportHeight: innerHeight, dockTop: dock?.top, dockHeight: dock?.height,
            rootZoom: getComputedStyle(document.documentElement).zoom, rootScrollPaddingBottom: getComputedStyle(document.documentElement).scrollPaddingBottom };
        });
        await info.attach(`layout-geometry-${mode}-${width}-zoom-${zoom}`, {
          body: JSON.stringify({ mode, width, zoom, document: geometry, control: focusGeometry }, null, 2), contentType: "application/json",
        });
        expect(focusGeometry.width).toBeGreaterThanOrEqual(44);
        expect(focusGeometry.height).toBeGreaterThanOrEqual(44);
        expect(focusGeometry, JSON.stringify({ mode, viewportWidth: width, zoom, ...focusGeometry })).toMatchObject({ clear: true });
        await page.screenshot({ path: info.outputPath(`plan-${mode}-${width}-zoom-${zoom}.png`), fullPage: true });
      }
    }
  });

  test("source-change replacement returns focus to the persistent Review heading after refresh", async ({ page, context }) => {
    const f = await seedPlanLayout();
    const drifted = await driftLayoutSource(f);
    await signIn(context, f.cookies.buyer);
    await showPlan(page, f);
    const review = page.getByRole("region", { name: planCopy.changesTitle, exact: true });
    const change = review.getByRole("article").filter({ has: page.getByRole("heading", { name: drifted.title, exact: true }) });
    await expect(change.getByText("Source changed", { exact: true })).toBeVisible();
    await change.getByRole("button", { name: planCopy.replaceStep, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: planCopy.replaceStep, exact: true });
    await dialog.getByRole("button", { name: planCopy.replaceStep, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(review.getByRole("heading", { name: planCopy.changesTitle, exact: true })).toBeFocused();
    await expect(change).toHaveCount(0);
    await expect(review.getByRole("heading", { name: planCopy.changesTitle, exact: true })).toBeFocused();
    const after = await planSnapshot(f.searchId);
    const previous = after.origins.find(row => row.stepId === drifted.id);
    expect(previous?.supersededByStepId).toBeTruthy();
    const next = after.steps.find(row => row.id === previous?.supersededByStepId);
    expect(next?.status).toBe("todo");
    expect(next?.sourceUrl).toBe(drifted.origin.generatedFields.source.url);
    expect(next?.sourceQuote).toBe(drifted.origin.generatedFields.source.quote);
  });

  test("native Next up anchors retain five tabs, Step detail clears them, and Back preserves context", async ({ browser }) => {
    const f = await seedPlanLayout();
    const context = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)", viewport: { width: 390, height: 844 } });
    try {
      await signIn(context, f.cookies.buyer);
      await context.addInitScript(() => {
        const planChrome: { type: string; nav?: { key: string; current: boolean }[] | null }[] = [];
        Object.assign(window, { planChrome, ReactNativeWebView: { postMessage: (value: string) => planChrome.push(JSON.parse(value)) } });
      });
      const page = await context.newPage();
      await localRequestsOnly(page);
      const lastNav = () => page.evaluate(() => (window as unknown as { planChrome: { type: string; nav: unknown }[] }).planChrome.filter(message => message.type === "chrome").at(-1)?.nav);
      await showPlan(page, f);
      const nav = ["homes", "offers", "add", "plan", "brief"].map(key => expect.objectContaining({ key, current: key === "plan" }));
      await expect.poll(lastNav).toEqual(nav);
      const before = await planSnapshot(f.searchId);
      const anchor = page.getByRole("region", { name: planCopy.nextUp, exact: true }).getByRole("link");
      const href = await anchor.getAttribute("href");
      expect(href).toMatch(/^#step-/);
      await anchor.focus(); await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`${appOrigin}${planPath(f)}${href}`);
      await expect.poll(lastNav).toEqual(nav);
      await page.goto(stepPath(f, f.professional.id));
      await expect(page.getByRole("heading", { level: 1, name: f.professional.title, exact: true })).toBeVisible();
      await expect.poll(lastNav).toBeNull();
      await page.getByRole("link", { name: planCopy.backToPlan, exact: true }).click();
      await expect(page).toHaveURL(`${appOrigin}${planPath(f)}#steps`);
      await expect(page.getByText(f.first.addressLine!, { exact: true }).first()).toBeVisible();
      await expect.poll(lastNav).toEqual(nav);
      expect(await planSnapshot(f.searchId)).toEqual(before);
    } finally { await context.close(); }
  });
});
