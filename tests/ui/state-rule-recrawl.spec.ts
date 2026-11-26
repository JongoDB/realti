import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { ruleJobs, ruleUsage, ruleSourceObservations, ruleReviewItems } from "../../lib/db/schema";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { appOrigin } from "./env.mjs";
import { seedHousehold } from "./session";

const households = new WeakMap<BrowserContext, Awaited<ReturnType<typeof seedHousehold>>>();

type Change = { variant: "unique" | "absent" | "ambiguous"; sourceId: string; ruleId: string; rootId: string; candidateId: string | null; quote: string; oldText: string; newText: string; canary: string };
async function fixture(context: BrowserContext, owner = true) {
  const seed = await seedHousehold();
  households.set(context, seed);
  const output = execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/ui/seed-state-rule-recrawl.ts", "--apply"], { encoding: "utf8", env: localNodeEnv(process.env) });
  const changes: Change[] = JSON.parse(output.trim().split("\n").at(-1)!);
  await context.addCookies([{ ...seed.cookies[owner ? "buyer" : "realtor"], url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
  return changes;
}
async function readOnlyGet(page: Page, path: string) {
  const snapshot = async () => Promise.all([
    getDb().select().from(ruleJobs).orderBy(ruleJobs.id),
    getDb().select().from(ruleUsage).orderBy(ruleUsage.id),
    getDb().select().from(ruleSourceObservations).orderBy(ruleSourceObservations.id),
    getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id),
  ]);
  const before = await snapshot();
  const response = await page.goto(path);
  expect(await snapshot()).toEqual(before);
  return response;
}
async function open(page: Page, change: Change) {
  await readOnlyGet(page, "/admin/state-rules?state=TX&cause=source_changed&status=pending");
  const item = page.locator(`#review-${change.rootId}`);
  await expect(item.getByRole("heading", { name: `${change.ruleId} · Version 1`, exact: true })).toBeVisible();
  const summary = item.locator("summary").filter({ hasText: `Source changes: ${change.sourceId}` });
  await summary.focus();
  await page.keyboard.press("Enter");
  const previous = item.getByRole("group", { name: `Previous source text: ${change.sourceId}`, exact: true });
  const current = item.getByRole("group", { name: `Current source text: ${change.sourceId}`, exact: true });
  return { item, summary, previous, current };
}

const browserErrors = new WeakMap<Page, string[]>();

test.describe("docs/specs/state-rules.md · RLT-39 owner recrawl review", () => {
  test.beforeEach(async ({ page }) => {
    const errors: string[] = []; browserErrors.set(page, errors);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });

  test.afterEach(async ({ page }) => { expect(browserErrors.get(page)).toEqual([]); });

  test("a fake recrawl exposes the full quoted and unquoted line diff without treating the old rule as a proposal", async ({ page, context }) => {
    const changes = await fixture(context), change = changes.find(row => row.variant === "unique")!;
    const { item, previous, current } = await open(page, change);
    expect((await previous.locator("pre").allTextContents()).join("")).toBe(change.oldText);
    expect((await current.locator("pre").allTextContents()).join("")).toBe(change.newText);
    await expect(previous.getByText("Removed", { exact: true }).first()).toBeVisible();
    await expect(current.getByText("Added", { exact: true }).first()).toBeVisible();
    await expect(previous.locator("mark")).toHaveText([change.quote]);
    await expect(current.locator("mark")).toHaveText([change.quote]);
    await expect(item.getByText("No proposed rule on file", { exact: true })).toBeVisible();
    await expect(item.getByRole("heading", { name: "Current rule", exact: true })).toBeVisible();
    await expect(item.getByRole("table", { name: "Rule changes", exact: true })).toHaveCount(0);
    await readOnlyGet(page, "/admin/state-rules?state=TX&cause=candidate&status=pending");
    const candidate = page.locator(`#review-${change.candidateId}`);
    await expect(candidate.getByRole("table", { name: "Rule changes", exact: true })).toBeVisible();
    await expect(candidate.getByRole("rowheader", { name: "citations", exact: true })).toBeVisible();
    await expect(candidate.getByRole("button", { name: "Run independent check", exact: true })).toBeDisabled();
  });

  test("removed and ambiguous quotes stay unhighlighted on the changed side and require a redraft", async ({ page, context }) => {
    const changes = await fixture(context);
    for (const change of changes.filter(row => row.variant !== "unique")) {
      const { item, previous, current } = await open(page, change);
      await expect(previous.locator("mark")).toHaveText([change.quote]);
      await expect(current.locator("mark")).toHaveCount(0);
      await expect(item.getByText("This quote no longer appears exactly once in the changed source. Review the full diff.", { exact: true })).toBeVisible();
      await expect(item.getByText("New evidence could not safely retarget this rule. Review the source changes and prepare a revised candidate.", { exact: true })).toBeVisible();
      expect((await current.locator("pre").allTextContents()).join("")).toBe(change.newText);
      expect(change.candidateId).toBeNull();
      await expect(item.getByText("No proposed rule on file", { exact: true })).toBeVisible();
    }
  });

  test("non-admin requests are not found and disclose no permitted snapshot or queue payload", async ({ page, context }) => {
    const changes = await fixture(context, false);
    const response = await readOnlyGet(page, "/admin/state-rules?cause=source_changed");
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    const body = await response!.text();
    for (const change of changes) for (const privateValue of [change.canary, change.sourceId, change.ruleId, change.quote, change.oldText, change.newText]) expect(body).not.toContain(privateValue);
    await expect(page.getByRole("button", { name: "Save candidate", exact: true })).toHaveCount(0);
    // Next not-found.md: streamed not-found responses carry 200; non-streamed responses carry 404.
    expect([200, 404]).toContain(response?.status());
  });

  test("an existing owner form cannot mutate review data after the browser signs in as a non-admin", async ({ page, context }) => {
    const changes = await fixture(context), change = changes.find(row => row.variant === "unique")!;
    const { item } = await open(page, change);
    const save = item.getByRole("button", { name: "Save candidate", exact: true });
    await expect(save).toBeEnabled();
    const before = await getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id);
    await context.clearCookies();
    await context.addCookies([{ ...households.get(context)!.cookies.realtor, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await save.click();
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    expect(await getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id)).toEqual(before);
  });

  for (const width of [320, 390, 1280]) {
    test(`owner source comparison is accessible by keyboard without overflow at ${width}px`, async ({ page, context }, info) => {
      const changes = await fixture(context), change = changes.find(row => row.variant === "unique")!;
      await page.setViewportSize({ width, height: 900 });
      const { item, previous, current, summary } = await open(page, change);
      await expect(summary).toBeFocused();
      await previous.focus();
      await expect(previous).toBeFocused();
      await current.focus();
      await expect(current).toBeFocused();
      await page.keyboard.press("End");
      await expect.poll(() => current.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const violations = (await new AxeBuilder({ page }).analyze()).violations;
      expect(violations.map(violation => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.map(node => node.target) })) ).toEqual([]);
      await item.screenshot({ path: info.outputPath(`source-recrawl-${width}.png`) });
    });
  }
});
