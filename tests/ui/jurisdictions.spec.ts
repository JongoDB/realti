import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { jurisdictionsCopy as copy } from "../../lib/copy/jurisdictions";
import { appOrigin } from "./env.mjs";
import { seedHousehold, seedRichHousehold } from "./session";

test.describe("docs/specs/deal-model.md — RLT-35 jurisdictions", () => {
  test("repairs resolved, split, partial, non-place and unavailable homes for family on mobile", async ({ page, context }) => {
    const rich = await seedRichHousehold();
    await context.addCookies([{ ...rich.cookies.family, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    const homeId = rich.homes.dogwood;
    // Existing household fixtures use drawings; this test needs no listing images or external requests.
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      return ["localhost", "127.0.0.1"].includes(url.hostname) ? route.continue() : route.abort();
    });
    for (const [street, expected] of [
      ["1400 John F Kennedy Blvd", "Philadelphia County"],
      ["200 W Washington St", "Phoenix Elementary District"],
      ["100 Rural Township Rd", copy.notInPlace],
      ["160 N Gulph Rd", "King of Prussia CDP"],
      ["100 Partial Coverage Rd", "Phoenix Elementary District"],
      ["100 Failed Lookup Rd", copy.missing],
    ] as const) {
      await getDb().update(homes).set({ addressLine: street, city: "Philadelphia", state: "PA", zip: "19107", imageUrl: null, listingPhotoUrls: [] }).where(eq(homes.id, homeId));
      await page.goto(`/s/${rich.searchId}/homes/${homeId}`);
      const section = page.getByRole("region", { name: copy.title });
      await expect(section).toBeVisible();
      const facts = page.getByRole("region", { name: "Property facts", exact: true });
      const schools = facts.getByRole("region", { name: "Schools", exact: true });
      await expect(facts).toBeVisible();
      const districtExpected = expected === "Phoenix Elementary District";
      await expect((districtExpected ? schools : section).getByText(expected, { exact: true }).first()).toBeVisible();
      if (street === "100 Failed Lookup Rd") {
        await expect(section.getByText(copy.notInPlace)).toHaveCount(0);
        await expect(section.getByText(copy.missing, { exact: true })).toHaveCount(5);
        await expect(section.getByText(copy.source)).toHaveCount(0);
        await expect(schools.getByText(copy.school, { exact: true })).toBeVisible();
      } else {
        await expect(section.getByRole("link", { name: copy.source })).toHaveAttribute("href", "https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html");
        await expect(section.locator("time")).toContainText("As of");
      }
      if (street === "200 W Washington St") {
        await expect(schools.getByText("Phoenix Union High School District", { exact: true })).toBeVisible();
        await expect(schools.getByText(copy.unified, { exact: true })).toHaveCount(0);
        await expect(section.getByText(copy.missing, { exact: true })).toHaveCount(0);
      }
      if (street === "100 Partial Coverage Rd") {
        const companion = schools.locator("dl > div").filter({ has: page.getByText(copy.secondary, { exact: true }) });
        await expect(companion).toContainText(copy.missing);
        await expect(companion).toContainText(/Ask the school district/);
      }
      if (street === "100 Failed Lookup Rd") await expect(section.getByText(copy.ask)).toBeVisible();
      if (districtExpected) {
        await expect(section.getByText("Phoenix Elementary District", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Phoenix Elementary District", { exact: true })).toHaveCount(1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await context.clearCookies();
    await page.goto(`/s/${rich.searchId}/homes/${homeId}`);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("region", { name: copy.title })).toHaveCount(0);
  });
  test("adds a public address and displays its persisted Census facts", async ({ page, context }) => {
    const household = await seedHousehold();
    await context.addCookies([{ ...household.cookies.buyer, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.goto(`/s/${household.searchId}/homes/new`);
    await expect(page.getByRole("button", { name: "Paste", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Enter facts by hand" }).click();
    await page.getByLabel("Listing link").fill("https://example.com/public-city-hall");
    await expect(page.getByText("Saved as a link. Add the facts you want to compare.")).toBeVisible();
    await page.getByRole("region", { name: "Check the facts" }).getByRole("button", { name: /^Address\b/ }).click();
    await page.getByLabel("Street address", { exact: true }).fill("1400 John F Kennedy Blvd");
    await page.getByLabel("City", { exact: true }).fill("Philadelphia");
    await page.getByLabel("State", { exact: true }).fill("PA");
    await page.getByLabel("ZIP", { exact: true }).fill("19107");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Add home", exact: true }).click();
    await page.waitForURL(new RegExp(`/s/${household.searchId}/homes/[0-9a-f-]{36}$`));
    const section = page.getByRole("region", { name: copy.title });
    await expect(section.getByText("Philadelphia County", { exact: true })).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    const homeId = new URL(page.url()).pathname.split("/").pop()!;
    const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
    expect(row.jurisdictionLookup?.status).toBe("resolved");
    expect(row.geocodeLatitude).toBe(0);
    expect(row.geocodeLongitude).toBe(0);
  });

});
