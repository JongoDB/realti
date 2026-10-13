import { expect, test } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { seedRichHousehold } from "./session";

// The rich seed runs through the dev server's database socket here, not PGlite in-process as in
// tests/ui/rich-seed.test.ts, so this checks it holds up where the screen specs use it.
test.describe("docs/specs/ui-overhaul.md", () => {
  test("seeds the rich household over the dev database and signs in every role", async ({ page, context }) => {
    const rich = await seedRichHousehold();
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      await context.clearCookies();
      await context.addCookies([
        { ...rich.cookies[role], url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false },
      ]);
      await page.goto(`/s/${rich.searchId}/homes/${rich.homes.mill}`);
      await expect(page.getByText("907 Old Mill Ct").first()).toBeVisible();
    }
  });
});
