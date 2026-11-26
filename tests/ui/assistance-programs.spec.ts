import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { planSnapshot } from "./seed-plan";
import { assistanceDetailPath, assistancePlanPath, assistanceSourceSnapshot, clearAssistanceAddress, fenceAssistanceSearch, seedAssistancePrograms, type AssistanceFixture } from "./seed-assistance-programs";
import type { SessionCookie } from "./session";

const title = "Ask about homebuyer assistance";
const notice = "You may qualify — check with PHFA or a participating lender. Realti has not checked eligibility.";
const aiNotice = "AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.";
const programs = ["Keystone Home Loan", "Keystone Advantage", "K-FIT", "PHFA Grant", "K-DATE", "ACCESS", "Employer Assisted Housing", "HOMEstead", "PHFA participating-lender directory"];
const appendix = "https://www.phfa.org/forms/sellersguide/appendices/a.pdf";

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
function reference(page: Page) {
  return page.getByRole("heading", { name: "Homebuyer assistance", exact: true }).locator("..").locator("..");
}
async function detail(page: Page, f: AssistanceFixture) {
  const response = await page.goto(assistanceDetailPath(f));
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await expect(reference(page)).toBeVisible();
  return response;
}
async function preview(page: Page, f: AssistanceFixture, query = "") {
  const response = await page.goto(`${assistancePlanPath(f)}${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Your Plan", exact: true })).toBeVisible();
  const summary = page.getByRole("main").locator("summary").filter({ hasText: title }).first();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(reference(page)).toBeVisible();
  return response;
}
async function publishedReference(page: Page) {
  const panel = reference(page);
  await expect(panel.getByText(notice, { exact: true })).toBeVisible();
  await expect(panel.getByText("Published criteria, not an eligibility check", { exact: true })).toBeVisible();
  await expect(panel.getByText(aiNotice, { exact: true })).toHaveCount(1);
  await expect(panel.locator(":scope > header").getByText(aiNotice, { exact: true })).toBeVisible();
  await expect(panel.getByText("Ask your lender", { exact: true })).toHaveCount(1);
  await expect(panel.getByText("Ask your lender", { exact: true })).toBeVisible();
  await expect(panel.locator(":scope > header").getByText("Automated source checks disabled", { exact: true })).toBeVisible();
  await expect(panel.getByRole("article")).toHaveCount(9);
  for (const name of programs) await expect(panel.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  for (const [label, value] of [["Income limit: 1–2 member households", "$147,200"], ["Income limit: 3 or more member households", "$171,700"], ["County purchase-price limit", "$730,600"]]) {
    const row = panel.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
    await expect(row.getByRole("link", { name: value, exact: true })).toHaveAttribute("href", appendix);
    await expect(row.getByText("Confirm with a PHFA participating lender", { exact: true })).toBeVisible();
  }
  await expect(panel.locator('time[datetime="2026-07-01"]').first()).toBeVisible();
  await expect(panel.locator('time[datetime="2026-11-26"]').first()).toBeVisible();
  await expect(panel.getByText(/^Effective for reservations on or after /).first()).toBeVisible();
  await expect(panel.locator('a[href="https://pm.phfa.org/forms/sellersguide/appendices/a.pdf"]').first()).toBeVisible();
  const homestead = panel.getByRole("article").filter({ has: page.getByRole("heading", { name: "HOMEstead", exact: true }) });
  await expect(homestead.getByText("HOMEstead details: Not on file · Ask PHFA", { exact: true })).toHaveCount(1);
  await expect(homestead.getByText("HOMEstead details: Not on file · Ask PHFA", { exact: true })).toBeVisible();
  await expect(homestead.getByText("Details: Not on file · Ask PHFA or your lender", { exact: true })).toHaveCount(0);
  await expect(homestead.locator('a[href="https://www.phfa.org/programs/purchase/"]').first()).toBeVisible();
  await expect(panel.getByText("Local assistance programs: Not on file · Ask your lender or housing counselor", { exact: true })).toBeVisible();
}

test.describe("docs/specs/cash-to-close.md · RLT-49 assistance reference", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });

  test("buyer and partner see both county income bands and nine unranked public programs", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    for (const role of ["buyer", "partner"] as const) {
      await signIn(context, f.cookies[role]);
      await detail(page, f);
      await publishedReference(page);
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("an agent sees public reference in an ID-free preview without completion or household history", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    await signIn(context, f.cookies.realtor);
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    const response = await preview(page, f);
    await publishedReference(page);
    const main = page.getByRole("main");
    await expect(main.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Mark done", exact: true })).toHaveCount(0);
    await expect(main.getByRole("region", { name: "Step history", exact: true })).toHaveCount(0);
    for (const step of before.steps) expect(await response!.text()).not.toContain(step.id);
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("TX without a catalog shows one gap and no automation status while retaining the neutral national reason", async ({ page, context }) => {
    const f = await seedAssistancePrograms({ state: "TX" });
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    for (const role of ["buyer", "realtor"] as const) {
      await signIn(context, f.cookies[role]);
      if (role === "buyer") await detail(page, f); else await preview(page, f);
      const panel = reference(page);
      const gap = panel.getByText("Program details: Not on file · Ask your lender", { exact: true });
      await expect(gap).toHaveCount(1);
      await expect(gap).toBeVisible();
      await expect(panel.getByText("Automated source checks disabled", { exact: true })).toHaveCount(0);
      await expect(panel.getByText("Automated source check overdue", { exact: true })).toHaveCount(0);
      await expect(panel.getByRole("article")).toHaveCount(0);
      await expect(panel.getByText(notice, { exact: true })).toHaveCount(0);
      await expect(panel.getByText(aiNotice, { exact: true })).toHaveCount(1);
      await expect(panel.getByText("Ask your lender", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("main").getByText("Review published homebuyer assistance references with your lender. Realti has not checked eligibility.", { exact: true })).toBeVisible();
      expect(await page.content()).not.toContain("$730,600");
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("family and outsiders receive no Plan or assistance detail", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    for (const role of ["family", "outsider"] as const) {
      await signIn(context, f.cookies[role]);
      for (const path of [assistancePlanPath(f), assistanceDetailPath(f)]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Homebuyer assistance", exact: true })).toHaveCount(0);
        await expect(page.getByText(notice, { exact: true })).toHaveCount(0);
        expect(await page.content()).not.toContain("$730,600");
      }
    }
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("reference views collect no applicant answers or interests and schedule no work", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    await signIn(context, f.cookies.buyer);
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    const posts: string[] = [];
    page.on("request", request => { if (request.method() === "POST") posts.push(request.url()); });
    await detail(page, f);
    for (const path of ["detail", "preview"] as const) {
      if (path === "preview") await preview(page, f, `?homeId=${f.other.id}`);
      const panel = reference(page);
      await expect(panel.locator("input,select,textarea,[contenteditable=true]")).toHaveCount(0);
      await expect(panel.getByRole("button")).toHaveCount(0);
      await expect(panel.getByText(/^(Eligible|Ineligible|Best program|Matched programs|Your eligibility result)$/i)).toHaveCount(0);
      expect(await page.evaluate(() => Object.entries(localStorage))).toEqual([]);
      expect(await page.evaluate(() => Object.entries(sessionStorage))).toEqual([]);
    }
    expect(posts).toEqual([]);
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("partner completion records review without eligibility or changed source readiness", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    await signIn(context, f.cookies.partner);
    const sources = await assistanceSourceSnapshot();
    await detail(page, f);
    await page.getByRole("button", { name: "Mark done", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Mark step done", exact: true });
    await dialog.getByLabel("What was completed? (optional)", { exact: true }).fill("Reviewed the public PHFA references with our lender.");
    await dialog.getByRole("button", { name: "Mark done", exact: true }).click();
    await expect(page.getByText("Status: Done", { exact: true })).toBeVisible();
    await publishedReference(page);
    const stored = await planSnapshot(f.searchId);
    expect(stored.steps.find(step => step.id === f.assistance.id)?.status).toBe("done");
    const completed = stored.events.filter(event => event.stepId === f.assistance.id && event.event === "step.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ actorUserId: f.users.partner, payload: { status: "done", note: "Reviewed the public PHFA references with our lender." } });
    expect(completed[0].payload).not.toHaveProperty("eligible");
    expect(completed[0].payload).not.toHaveProperty("assistanceReadiness");
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("no selected home and a cleared address cannot reuse historic county limits", async ({ page, context }) => {
    const f = await seedAssistancePrograms();
    await signIn(context, f.cookies.buyer);
    await preview(page, f, "?homeId=");
    await expect(reference(page).getByText("Choose a saved home to see its costs and programs. Not on file · Ask your lender or title company", { exact: true })).toBeVisible();
    await expect(reference(page).getByRole("article")).toHaveCount(0);
    await clearAssistanceAddress(f);
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    await detail(page, f);
    await expect(reference(page).getByRole("article")).toHaveCount(0);
    for (const value of ["$730,600", "$147,200", "$171,700"]) await expect(reference(page).getByText(value, { exact: true })).toHaveCount(0);
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  test("existing deletion fences hide assistance with rollout flags disabled", async ({ page, context }) => {
    test.skip(process.env.TRUST_DELETION_ENABLED === "true" || process.env.TRUST_CLEANUP_ENABLED === "true", "Existing fences must survive disabled deletion flags.");
    const f = await seedAssistancePrograms();
    await fenceAssistanceSearch(f);
    await signIn(context, f.cookies.buyer);
    const before = await planSnapshot(f.searchId), sources = await assistanceSourceSnapshot();
    const response = await page.goto(assistancePlanPath(f));
    await expect(page.getByRole("status")).toHaveText(/^The buyer scheduled this search for deletion on /);
    await expect(page.getByRole("heading", { name: "Homebuyer assistance", exact: true })).toHaveCount(0);
    expect(await response!.text()).not.toContain("$730,600");
    expect(await planSnapshot(f.searchId)).toEqual(before);
    expect(await assistanceSourceSnapshot()).toEqual(sources);
  });

  for (const width of [320, 390, 1280]) {
    test(`reference detail and preview support keyboard access and unfiltered axe at ${width}px`, async ({ page, context }, info) => {
      const f = await seedAssistancePrograms();
      await signIn(context, f.cookies.buyer);
      await page.setViewportSize({ width, height: 900 });
      for (const mode of ["detail", "preview"] as const) {
        if (mode === "detail") await detail(page, f); else await preview(page, f, `?homeId=${f.other.id}`);
        await publishedReference(page);
        const link = reference(page).getByRole("link", { name: "$730,600", exact: true });
        await link.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
        await expect(link).toBeInViewport();
        const box = await link.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect((await new AxeBuilder({ page }).analyze()).violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => node.target) }))).toEqual([]);
        await page.screenshot({ path: info.outputPath(`assistance-${mode}-${width}.png`), fullPage: true });
      }
    });
  }

  test("whole-page 200% zoom retains notices, county amounts and keyboard focus", async ({ page, context }, info) => {
    const f = await seedAssistancePrograms();
    await signIn(context, f.cookies.buyer);
    await page.setViewportSize({ width: 640, height: 900 });
    await detail(page, f);
    // Scale root scroll padding together with the fixed phone navigation.
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await publishedReference(page);
    const link = reference(page).getByRole("link", { name: "$730,600", exact: true });
    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    const geometry = await link.evaluate(element => {
      const box = element.getBoundingClientRect(), dock = document.querySelector('[data-slot="tab-bar"]')?.getBoundingClientRect();
      return { width: box.width, height: box.height, clear: box.top >= 0 && box.bottom <= (dock?.height ? dock.top : innerHeight), fits: document.documentElement.scrollWidth <= innerWidth };
    });
    expect(geometry).toMatchObject({ clear: true, fits: true });
    expect(geometry.width).toBeGreaterThanOrEqual(44);
    expect(geometry.height).toBeGreaterThanOrEqual(44);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: info.outputPath("assistance-detail-200-percent.png"), fullPage: true });
  });
});
