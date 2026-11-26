import { expect, test, type Page } from "@playwright/test";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { captureCspViolations } from "./csp-violations";
import { appOrigin } from "./env.mjs";
import { homeById } from "./seed-add";
import { seedBuyerSession } from "./session";

async function setFact(page: Page, row: string, field: string, value: string) {
  await page.getByRole("region", { name: "Check the facts" }).getByRole("button", { name: new RegExp(`^${row}\\b`) }).click();
  await page.getByLabel(field, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

test.describe("docs/specs/ci-hardening.md · RLT-32 sparse stale home forms", () => {
  test("two stale Edit facts forms preserve independent scalar and trait changes in production", async ({ page, context }) => {
    const buyer = await seedBuyerSession();
    await context.addCookies([{ name: buyer.cookieName, value: buyer.cookieValue,
      domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    const violations = await captureCspViolations(context);
    const outbound: string[] = [];
    await context.route("**/*", route => {
      if (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname)) return route.continue();
      outbound.push(route.request().url());
      return route.abort();
    });
    const second = await context.newPage();
    const detail = `/s/${buyer.searchId}/homes/${buyer.homeId}`;
    await Promise.all([page.goto(`${detail}/edit`), second.goto(`${detail}/edit`)]);
    for (const tab of [page, second]) await expect(tab.getByRole("heading", { name: "Edit facts", exact: true })).toBeVisible();
    await setFact(page, "Beds", "Beds", "4");
    await setFact(page, "Stories", "Stories", "2");
    await setFact(second, "Baths", "Baths", "3");
    await second.getByRole("button", { name: /^More facts/ }).click();
    await setFact(second, "Garage stalls", "Garage stalls", "0");
    await page.getByRole("button", { name: "Save home", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${detail}$`));
    await second.getByRole("button", { name: "Save home", exact: true }).click();
    await expect(second).toHaveURL(new RegExp(`${detail}$`));
    const home = await homeById(buyer.homeId);
    expect(home?.beds).toBe(4); expect(home?.baths).toBe(3);
    expect(home?.traitFacts).toEqual({ stories: 2, garageStalls: 0 });
    expect(home?.fieldProvenance).toMatchObject({ beds: "user", baths: "user" });
    expect(violations).toEqual([]);
    expect(outbound).toEqual([]);
  });
});
