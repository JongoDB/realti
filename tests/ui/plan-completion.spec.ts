import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { memberships, planEvents, steps } from "../../lib/db/schema";
import { completionCopy } from "../../lib/copy/plan";
import { seedHousehold } from "./session";
import { appOrigin } from "./env.mjs";

async function seedStep() {
  const f = await seedHousehold();
  const [buyer] = await getDb().select().from(memberships).where(eq(memberships.searchId, f.searchId));
  const output = execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/ui/create-completion-step.ts", "--apply", buyer.userId, f.searchId], { encoding: "utf8", env: localNodeEnv(process.env) });
  const { stepId } = JSON.parse(output.trim().split("\n").at(-1)!);
  return { ...f, stepId: stepId as string, url: `/__e2e/components?searchId=${f.searchId}&stepId=${stepId}` };
}
test.describe("docs/specs/plan.md — completion controls (RLT-46)", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  });
  for (const width of [320, 1280]) {
    test(`partner completes professional work by keyboard at ${width}px`, async ({ page, context }, info) => {
      const f = await seedStep();
      await context.addCookies([{ ...f.cookies.partner, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(f.url);
      const mark = page.getByRole("button", { name: "Mark done", exact: true });
      await mark.focus(); await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toHaveAccessibleName(completionCopy.warning("Lender"));
      await expect(dialog.getByText(completionCopy.help)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(mark).toBeFocused();
      expect(await getDb().select().from(planEvents)).toHaveLength(0);
      await page.keyboard.press("Enter");
      await dialog.getByRole("button", { name: "Mark done myself" }).click();
      await expect(dialog.getByLabel(completionCopy.note, { exact: true })).toBeFocused();
      await expect(dialog.getByRole("alert")).toHaveText(completionCopy.required);
      await dialog.getByLabel(completionCopy.note, { exact: true }).fill("Discussed next steps with our lender. <plain text>");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      // Tab cycles inside the modal, including the shared close affordance.
      for (let i = 0; i < 7; i++) {
        await page.keyboard.press("Tab");
        expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
      }
      await page.screenshot({ path: info.outputPath(`completion-dialog-${width}.png`), fullPage: true });
      await page.setViewportSize({ width: 640, height: 900 });
      await page.evaluate(() => { document.body.style.zoom = "2"; });
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(el => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })).toBe(true);
      await dialog.getByRole("button", { name: "Mark done myself" }).scrollIntoViewIfNeeded();
      await expect(dialog.getByRole("button", { name: "Mark done myself" })).toBeInViewport();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: info.outputPath(`completion-dialog-zoom-${width}.png`), fullPage: true });
      await page.evaluate(() => { document.body.style.zoom = "1"; });
      await page.setViewportSize({ width, height: 900 });
      await dialog.getByRole("button", { name: "Mark done myself" }).focus(); await page.keyboard.press("Enter");
      await expect(page.getByRole("status")).toHaveText(completionCopy.saved);
      const reopen = page.getByRole("button", { name: "Reopen step" });
      await expect(reopen).toBeFocused();
      await expect(page.getByText(/Marked done by Pat for Lender/).first()).toBeVisible();
      await expect(page.getByText("Discussed next steps with our lender. <plain text>")).toBeVisible();
      expect((await getDb().select().from(planEvents))[0].actorRole).toBe("partner");
      await reopen.click();
      await expect(page.getByText("Status: To do", { exact: true })).toBeVisible();
      await expect(page.getByText("Discussed next steps with our lender. <plain text>")).toBeVisible();
      expect((await getDb().select().from(steps))[0].completedAt).toBeNull();
      await expect(page.getByRole("button", { name: "Start step" })).toBeEnabled();
      await page.getByRole("button", { name: "Start step" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText("Status: In progress", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Mark done", exact: true })).toBeFocused();
      await expect(page.getByRole("button", { name: "Reset to to do" })).toBeEnabled();
      await page.getByRole("button", { name: "Reset to to do" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText("Status: To do", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Mark done", exact: true })).toBeFocused();
      await page.setViewportSize({ width: 640, height: 900 });
      await page.evaluate(() => { document.body.style.zoom = "2"; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  }
  test("a stale save retains the note and focuses the error without claiming success", async ({ page, context }) => {
    const f = await seedStep();
    await context.addCookies([{ ...f.cookies.buyer, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.goto(f.url);
    await page.getByRole("button", { name: "Mark done", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(completionCopy.note, { exact: true }).fill("Keep my note");
    await getDb().update(steps).set({ title: "Changed while open", updatedAt: new Date() }).where(eq(steps.id, f.stepId));
    await dialog.getByRole("button", { name: "Mark done myself" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(completionCopy.stale);
    await expect(dialog.getByRole("alert")).toBeFocused();
    await expect(dialog.getByLabel(completionCopy.note, { exact: true })).toHaveValue("Keep my note");
    expect(await getDb().select().from(planEvents)).toHaveLength(0);
  });
});

test("docs/specs/plan.md — failed and pending completion retain input and allow one explicit retry", async ({ page, context }) => {
  const f = await seedStep();
  await context.addCookies([{ ...f.cookies.partner, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
  await page.goto(f.url);
  await page.getByRole("button", { name: "Mark done", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(completionCopy.note, { exact: true }).fill("Keep this after a network failure");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let failNext = true;
  await page.route("**/*", async route => {
    if (!["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname)) return route.abort();
    if (route.request().method() === "POST" && route.request().headers()["next-action"] && failNext) {
      failNext = false;
      await held;
      await route.fulfill({ status: 500, contentType: "text/plain", body: "Local fixture failure" });
    } else await route.continue();
  });
  const submit = dialog.getByRole("button", { name: "Mark done myself" });
  await submit.click();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Enter");
  expect(await getDb().select().from(planEvents)).toHaveLength(0);
  release();
  await expect(dialog.getByRole("alert")).toHaveText(completionCopy.failed);
  await expect(dialog.getByLabel(completionCopy.note, { exact: true })).toHaveValue("Keep this after a network failure");
  await submit.click();
  await expect(page.getByRole("status")).toHaveText(completionCopy.saved);
  expect(await getDb().select().from(planEvents)).toHaveLength(1);
});
