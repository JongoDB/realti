import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { appOrigin } from "./env.mjs";
import { seedRichHousehold } from "./session";

test("docs/specs/property-facts.md — PA DEP empty-map caveat and Census school links retain official sources and dates", async ({ page }) => {
  const rich = await seedRichHousehold();
  await page.context().addCookies([{ ...rich.cookies.family, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
  await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await getDb().update(homes).set({ addressLine: "1400 John F Kennedy Blvd", city: "Philadelphia", state: "PA", zip: "19107", imageUrl: null, listingPhotoUrls: [] }).where(eq(homes.id, rich.homes.dogwood));
  await page.goto(`/s/${rich.searchId}/homes/${rich.homes.dogwood}`);
  const panel = page.getByRole("region", { name: "Property facts", exact: true });
  const mine = panel.locator("dl > div").filter({ has: page.getByText("Mine subsidence", { exact: true }) });
  await expect(mine).toContainText("No mapped mining/coal area returned; DEP's map may be incomplete. Confirm with DEP.");
  await expect(mine).toContainText("As-of date: Not on file");
  await expect(mine).toContainText(/Checked \d{4}-\d{2}-\d{2}/);
  await expect(mine).toContainText("Address location from US Census Geocoder; confirm with the source.");
  await expect(mine.getByRole("link", { name: "Source: Pennsylvania DEP", exact: true })).toHaveAttribute("href", "https://www.pa.gov/services/dep/apply-for-department-of-environmental-protection-mine-subsidence-insurance");
  const schools = panel.getByRole("region", { name: "Schools", exact: true });
  await expect(schools).toContainText("Unified official name");
  await expect(schools).toContainText("Ask the school district to confirm assignment/attendance boundaries.");
  await expect(schools).toContainText("Find this district on Future Ready PA Index");
  await expect(schools).toContainText("Link verified 2026-11-12");
  await expect(schools.getByRole("link", { name: "Source: Future Ready PA Index", exact: true })).toHaveAttribute("href", "https://www.futurereadypa.org/");
  await expect(schools).not.toContainText(/rating|ranking|test scores|greatschools/i);
});
