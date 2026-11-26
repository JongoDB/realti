import { expect, test } from "@playwright/test";
import { readIntake } from "../../lib/plans/model";
import { appOrigin } from "./env.mjs";
import { planSnapshot, seedPlanPreview } from "./seed-plan";

test.describe("docs/specs/plan.md", () => {
  test("another home's link writes nothing until Use this home", async ({ page, context }) => {
    const f = await seedPlanPreview();
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    await context.addCookies([{ ...f.cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.goto(`/s/${f.searchId}`);
    const before = await planSnapshot(f.searchId);
    expect(readIntake(before.plan.facts).contextHomeId).toBe(f.first.id);
    const card = page.locator("article").filter({ has: page.locator(`a[href="/s/${f.searchId}/homes/${f.other.id}"]`) });
    await card.getByRole("button", { name: /^More/ }).click();
    const previewLink = page.getByRole("menuitem", { name: "View Plan for this home", exact: true });
    await expect(previewLink).toBeVisible();
    await expect(previewLink).toHaveAttribute("href", `/s/${f.searchId}/plan?homeId=${f.other.id}`);
    await previewLink.click();
    await expect(page.getByRole("heading", { name: "Your Plan", exact: true })).toBeVisible();
    await expect(page.getByText(`Preview for ${f.other.addressLine}`, { exact: true })).toBeVisible();
    expect(await planSnapshot(f.searchId)).toEqual(before);
    await expect(page.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
    for (const step of before.steps) expect(await page.content()).not.toContain(step.id);
    await page.getByRole("button", { name: "Use this home", exact: true }).click();
    await expect.poll(async () => readIntake((await planSnapshot(f.searchId)).plan.facts).contextHomeId).toBe(f.other.id);
    const after = await planSnapshot(f.searchId);
    expect(after.steps).toEqual(before.steps);
    expect(after.events.filter(row => row.event === "plan.context_changed")).toHaveLength(before.events.filter(row => row.event === "plan.context_changed").length + 1);
    await expect(page.getByText(`Preview for ${f.other.addressLine}`, { exact: true })).toHaveCount(0);
  });
});
