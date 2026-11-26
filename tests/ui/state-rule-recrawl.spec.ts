import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { ruleJobs, ruleUsage, ruleSourceObservations, ruleReviewItems } from "../../lib/db/schema";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { appOrigin } from "./env.mjs";
import { seedHousehold } from "./session";

const households = new WeakMap<BrowserContext, Awaited<ReturnType<typeof seedHousehold>>>();

type Change = { state: "TX" | "PA" | "MD"; changed: boolean; variant: "unique" | "absent" | "ambiguous"; sourceId: string; ruleId: string; rootId: string; candidateId: string | null; quote: string; oldText: string; newText: string; canary: string; oldBytes: number; newBytes: number; newHash: string };
type SeedResult = { changes: Change[]; overviewBytes: number; overviewBytesByState: Record<string, number>; reviewItemCountByState: Record<string, number> };
function seedChanges(mode?: "growth-start" | string[]): SeedResult {
  const output = execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/ui/seed-state-rule-recrawl.ts", "--apply", ...(mode === "growth-start" ? ["--growth-start"] : mode ? ["--change-existing", JSON.stringify(mode)] : [])], { encoding: "utf8", env: localNodeEnv(process.env) });
  return JSON.parse(output.trim().split("\n").at(-1)!);
}
async function fixture(context: BrowserContext, owner = true, growth = false) {
  const seed = await seedHousehold();
  households.set(context, seed);
  const data = seedChanges(growth ? "growth-start" : undefined);
  await context.addCookies([{ ...seed.cookies[owner ? "buyer" : "realtor"], url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
  return data;
}
async function readMetadata() {
  return Promise.all([
    getDb().select().from(ruleJobs).orderBy(ruleJobs.id),
    getDb().select().from(ruleUsage).orderBy(ruleUsage.id),
    getDb().select().from(ruleSourceObservations).orderBy(ruleSourceObservations.id),
    getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id),
  ]);
}
async function readOnlyGet(page: Page, path: string) {
  const before = await readMetadata();
  const response = await page.goto(path);
  expect(await readMetadata()).toEqual(before);
  return response;
}
async function open(page: Page, change: Change) {
  await readOnlyGet(page, "/admin/state-rules?state=TX&cause=source_changed&status=pending");
  const item = page.locator(`#review-${change.rootId}`);
  await expect(item.getByRole("heading", { name: `${change.ruleId} · Version 1`, exact: true })).toBeVisible();
  await expect(item.getByRole("button", { name: "Save candidate", exact: true })).toHaveCount(0);
  const before = await readMetadata();
  await item.getByRole("link", { name: "View review item", exact: true }).click();
  await expect(item.getByRole("heading", { name: "Current rule", exact: true })).toBeVisible();
  expect(await readMetadata()).toEqual(before);
  const summary = item.locator("summary").filter({ hasText: `Source changes: ${change.sourceId}` });
  await summary.focus();
  await page.keyboard.press("Enter");
  const previous = item.getByRole("group", { name: `Previous source text: ${change.sourceId}`, exact: true });
  const current = item.getByRole("group", { name: `Current source text: ${change.sourceId}`, exact: true });
  return { item, summary, previous, current };
}

type BrowserFailure = { type: "pageerror"; message: string } | { type: "console"; message: string; url: string };
const browserErrors = new WeakMap<Page, BrowserFailure[]>();

test.describe("docs/specs/state-rules.md · RLT-39 owner recrawl review", () => {
  test.beforeEach(async ({ page }) => {
    const errors: BrowserFailure[] = []; browserErrors.set(page, errors);
    page.on("pageerror", error => errors.push({ type: "pageerror", message: error.message }));
    page.on("console", message => { if (message.type() === "error") errors.push({ type: "console", message: message.text(), url: message.location().url }); });
    await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });

  test.afterEach(async ({ page }) => { expect(browserErrors.get(page)).toEqual([]); });

  test("a fake recrawl exposes the full quoted and unquoted line diff without treating the old rule as a proposal", async ({ page, context }) => {
    const { changes } = await fixture(context), change = changes.find(row => row.variant === "unique")!;
    const { item, previous, current } = await open(page, change);
    expect((await previous.locator("pre").allTextContents()).join("")).toBe(change.oldText);
    expect((await current.locator("pre").allTextContents()).join("")).toBe(change.newText);
    await expect(previous.getByText("Removed", { exact: true }).first()).toBeVisible();
    await expect(current.getByText("Added", { exact: true }).first()).toBeVisible();
    await expect(previous.locator("mark")).toHaveText([change.quote]);
    await expect(current.locator("mark")).toHaveText([change.quote]);
    const proposal = item.getByRole("link", { name: "View proposed rule", exact: true });
    await expect(proposal).toBeVisible();
    expect(new URL((await proposal.getAttribute("href"))!, appOrigin).searchParams.get("item")).toBe(change.candidateId);
    await expect(item.getByRole("heading", { name: "Current rule", exact: true })).toBeVisible();
    await expect(item.getByRole("table", { name: "Rule changes", exact: true })).toHaveCount(0);
    const before = await readMetadata();
    await proposal.click();
    const candidate = page.locator(`#review-${change.candidateId}`);
    await expect(candidate.getByRole("table", { name: "Rule changes", exact: true })).toBeVisible();
    await expect(candidate.getByRole("rowheader", { name: "citations", exact: true })).toBeVisible();
    await expect(candidate.getByRole("button", { name: "Run independent check", exact: true })).toBeDisabled();
    expect(await readMetadata()).toEqual(before);
  });

  test("removed and ambiguous quotes stay unhighlighted on the changed side and require a redraft", async ({ page, context }) => {
    const { changes } = await fixture(context);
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
    const { changes } = await fixture(context, false);
    const response = await readOnlyGet(page, "/admin/state-rules?cause=source_changed");
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    const body = await response!.text();
    for (const change of changes) for (const privateValue of [change.canary, change.sourceId, change.ruleId, change.quote, change.oldText, change.newText]) expect(body).not.toContain(privateValue);
    await expect(page.getByRole("button", { name: "Save candidate", exact: true })).toHaveCount(0);
    // Next not-found.md: streamed not-found responses carry 200; non-streamed responses carry 404.
    expect([200, 404]).toContain(response?.status());
    const change = changes[0];
    for (const path of [
      `/admin/state-rules?item=${change.rootId}`,
      `/admin/state-rules?ruleId=${encodeURIComponent(change.ruleId)}&version=1`,
      `/admin/state-rules?sourceId=${encodeURIComponent(change.sourceId)}&hash=${change.newHash}`,
    ]) {
      const denied = await readOnlyGet(page, path);
      await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
      const payload = await denied!.text();
      for (const row of changes) for (const privateValue of [row.canary, row.quote, row.oldText, row.newText]) expect(payload).not.toContain(privateValue);
      await expect(page.getByRole("button", { name: "Save candidate", exact: true })).toHaveCount(0);
      expect([200, 404]).toContain(denied?.status());
    }
  });

  test("an existing owner form cannot mutate review data after the browser signs in as a non-admin", async ({ page, context }) => {
    const { changes } = await fixture(context), change = changes.find(row => row.variant === "unique")!;
    const { item } = await open(page, change);
    const save = item.getByRole("button", { name: "Save candidate", exact: true });
    await expect(save).toBeEnabled();
    const before = await getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id);
    await context.clearCookies();
    await context.addCookies([{ ...households.get(context)!.cookies.realtor, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    const actionUrl = new URL(page.url());
    expect(actionUrl.origin).toBe(appOrigin);
    expect(actionUrl.pathname).toBe("/admin/state-rules");
    const deniedResponse = page.waitForResponse(response => response.request().method() === "POST" && response.url() === actionUrl.href);
    await save.click();
    const denied = await deniedResponse;
    expect([200, 404]).toContain(denied.status());
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    expect(await getDb().select().from(ruleReviewItems).orderBy(ruleReviewItems.id)).toEqual(before);
    if (denied.status() === 404) {
      // Chromium reports this intentionally denied HTTP response as a resource
      // error. Accept only its exact message/location; application errors stay fatal.
      await expect.poll(() => browserErrors.get(page)).toEqual([{
        type: "console", message: "Failed to load resource: the server responded with a status of 404 (Not Found)", url: actionUrl.href,
      }]);
      browserErrors.get(page)!.splice(0, 1);
    }
  });

  for (const width of [320, 390, 1280]) {
    test(`owner source comparison is accessible by keyboard without overflow at ${width}px`, async ({ page, context }, info) => {
      const { changes } = await fixture(context), change = changes.find(row => row.variant === "unique")!;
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

  test("overview transport stays independent of snapshot size and below 4 KB per added review item", async ({ page, context }, info) => {
    const baseline = await fixture(context, true, true);
    const large = baseline.changes.filter(change => change.state === "PA");
    const small = baseline.changes.filter(change => change.state === "MD");
    expect(large).toHaveLength(10);
    expect(small).toHaveLength(10);
    expect(large.filter(change => change.changed)).toHaveLength(1);
    expect(small.every(change => change.changed)).toBe(true);
    expect(baseline.reviewItemCountByState.PA).toBe(2);
    expect(baseline.reviewItemCountByState.MD).toBe(20);
    for (const bytes of Object.values(baseline.overviewBytesByState)) {
      expect(bytes).toBeGreaterThan(0);
      expect(bytes).toBeLessThan(200_000);
    }
    const overview = async (state: "PA" | "MD", changes: Change[]) => {
      const response = await readOnlyGet(page, `/admin/state-rules?state=${state}`);
      const body = await response!.body();
      expect(body.toString("utf8")).not.toContain("PERMITTED_SNAPSHOT_");
      // Every expected row must be visible; pagination cannot mask growth.
      for (const change of changes) for (const id of [change.rootId, change.candidateId]) {
        expect(id).toBeTruthy();
        await expect(page.locator(`#review-${id}`)).toBeVisible();
      }
      await expect(page.getByRole("button", { name: "Save candidate", exact: true })).toHaveCount(0);
      await expect(page.getByRole("group", { name: /^Previous source text:/ })).toHaveCount(0);
      return body;
    };
    const firstBody = await overview("PA", large.filter(change => change.changed));
    // Both ten-source cohorts are already registered. Change only the nine
    // remaining PA sources; preserve all immutable evidence and registrations.
    const unchangedIds = large.filter(change => !change.changed).map(change => change.sourceId);
    const added = seedChanges(unchangedIds);
    expect(added.changes).toHaveLength(9);
    expect(added.changes.every(change => change.changed)).toBe(true);
    expect(added.changes.map(change => change.sourceId).sort()).toEqual([...unchangedIds].sort());
    const changes = [...large.filter(change => change.changed), ...added.changes];
    expect(new Set(changes.map(change => change.sourceId)).size).toBe(10);
    for (const change of [...changes, ...small]) {
      const expectedBytes = change.state === "PA" ? 500_000 : 50_000;
      expect(change.oldBytes).toBe(expectedBytes);
      expect(change.newBytes).toBe(expectedBytes + 1);
    }
    // These calls describe the same completed database, including global
    // registry/control metadata; only the equally-sized state queue differs.
    const tenLargeBody = await overview("PA", changes);
    const tenSmallBody = await overview("MD", small);
    const addedReviewItems = added.reviewItemCountByState.PA;
    expect(addedReviewItems).toBe(18);
    expect(baseline.reviewItemCountByState.PA + addedReviewItems).toBe(20);
    expect(added.overviewBytesByState.PA).toBeGreaterThan(0);
    expect(added.overviewBytesByState.PA).toBeLessThan(200_000);
    expect(added.overviewBytesByState.MD).toBeGreaterThan(0);
    expect(added.overviewBytesByState.MD).toBeLessThan(200_000);
    const metrics = {
      baselineResponseBytes: firstBody.byteLength,
      tenLargeResponseBytes: tenLargeBody.byteLength,
      tenSmallResponseBytes: tenSmallBody.byteLength,
      growthBytes: tenLargeBody.byteLength - firstBody.byteLength,
      addedReviewItems,
      growthBytesPerReviewItem: (tenLargeBody.byteLength - firstBody.byteLength) / addedReviewItems,
      snapshotSizeResponseDifferenceBytes: Math.abs(tenLargeBody.byteLength - tenSmallBody.byteLength),
      baselineDtoBytes: baseline.overviewBytesByState.PA,
      tenLargeDtoBytes: added.overviewBytesByState.PA,
      tenSmallDtoBytes: added.overviewBytesByState.MD,
    };
    const metricsPath = info.outputPath("overview-growth.json");
    await writeFile(metricsPath, JSON.stringify(metrics));
    await info.attach("overview-growth.json", { path: metricsPath, contentType: "application/json" });
    expect(metrics.growthBytesPerReviewItem).toBeLessThan(4_000);
    expect(metrics.snapshotSizeResponseDifferenceBytes).toBeLessThan(5_000);
  });

});
