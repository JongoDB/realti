import AxeBuilder from "@axe-core/playwright";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { homes, memberships, propertyFactSources } from "../../lib/db/schema";
import { registrationSchema, type PropertyFactsDTO } from "../../lib/property-facts/model";
import pa from "../../data/property-facts/registrations/PA.json";
import { createSearch } from "../../lib/searches/create-search";
import { appOrigin } from "./env.mjs";
import { seedRichHousehold } from "./session";
import { setupClock } from "./clock";

async function openFamily(page: Page, publicAddress = false) {
  const rich = await seedRichHousehold();
  await page.context().addCookies([{ ...rich.cookies.family, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
  await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await getDb().update(homes).set({
    addressLine: publicAddress ? "1400 John F Kennedy Blvd" : "100 Failed Lookup Rd",
    city: "Philadelphia", state: "PA", zip: "19107", imageUrl: null, listingPhotoUrls: [],
  }).where(eq(homes.id, rich.homes.dogwood));
  return { rich, path: `/s/${rich.searchId}/homes/${rich.homes.dogwood}` };
}

const pending: PropertyFactsDTO = {
  checking: true,
  groups: [{ id: "hazards", label: "Hazards", rows: [{
    key: "flood.zone", label: "Flood zone", value: null, state: "checking",
    source: { label: "FEMA", url: "https://msc.fema.gov/portal/home" },
    asOf: null, checkedAt: null, followUp: "Ask your insurance agent.",
  }] }],
};

// Exercise the real client action dispatcher with a fixture Flight result, without scheduling
// work or introducing test-only entry points in application code.
async function fixturePolls(page: Page, result: (attempt: number) => { ok: true; value: PropertyFactsDTO }) {
  const attempts: number[] = [];
  await page.route("**/s/*/homes/*", async route => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    attempts.push(attempts.length + 1);
    await route.fulfill({ status: 200, contentType: "text/x-component", body: `0:{"a":"$@1","f":"","b":""}\n1:${JSON.stringify(result(attempts.length))}\n` });
  });
  return attempts;
}

async function pendingLease(homeId: string) {
  const scope = and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, "fema.nri"));
  // The enabled NRI adapter supplies the actual input key and recorded fixture result.
  await expect.poll(async () => (await getDb().select().from(propertyFactSources).where(scope))[0]?.status).toBe("ready");
  await getDb().update(propertyFactSources).set({
    status: "pending", attemptId: crypto.randomUUID(), leaseUntil: new Date(Date.now() + 30_000),
    retryAfter: null, expiresAt: null, reason: null, checkedAt: null, facts: {},
  }).where(scope);
  return scope;
}

test.describe("docs/specs/property-facts.md — RLT-54", () => {
  test("RLT-52 Philadelphia entries keep per-record provenance and wrap on phones without people data", async ({ page }) => {
    const { path, rich } = await openFamily(page, true);
    await page.goto(path);
    const scope = and(eq(propertyFactSources.homeId, rich.homes.dogwood), eq(propertyFactSources.sourceId, "pa.violations"));
    await expect.poll(async () => (await getDb().select().from(propertyFactSources).where(scope))[0]?.status).toBe("unavailable");
    const registration = registrationSchema.parse(pa).sources.find(s => s.id === "pa.violations")!;
    const datasetVersion = `phl-current-1-${createHash("sha256").update(JSON.stringify(registration)).digest("hex")}`;
    const checkedAt = "2026-11-12T12:00:00.000Z";
    await getDb().update(propertyFactSources).set({ status: "ready", reason: null, retryAfter: null, expiresAt: new Date(Date.now() + 86400000), checkedAt: new Date(checkedAt), facts: {
      "pa.violations": { key: "pa.violations", value: { records: [{ caseNumber: "C1", number: "V1", code: "PM-1", title: "EXTERIOR STRUCTURE", date: "2026-02-03", status: "OPEN", resolutionDate: null, caseCreatedDate: "2026-01-01", caseStatus: "OPEN" }], more: true },
        provenance: { publisher: "Philadelphia L&I", sourceUrl: "https://atlas.phila.gov/", sourceRecordId: "001234567", area: { kind: "parcel", id: "001234567", name: null }, period: null, datasetVersion, modeled: false, retrievedAt: checkedAt } },
    } }).where(scope);
    await page.reload();
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    const violation = panel.locator("dl > div").filter({ has: page.getByText("L&I violations", { exact: true }) });
    await expect(violation).toContainText("EXTERIOR STRUCTURE");
    await expect(violation).toContainText("As of 2026-02-03");
    await expect(violation).toContainText("Checked 2026-11-12");
    await expect(violation).toContainText("More records at Philadelphia Atlas");
    await expect(violation).toContainText("This is not a clearance; confirm with L&I.");
    await expect(violation.getByRole("link", { name: "Source: Philadelphia L&I", exact: true })).toHaveAttribute("href", "https://atlas.phila.gov/");
    expect(await panel.innerText()).not.toMatch(/opa_owner|contractor|violationdescription|1400 John F Kennedy/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('section[aria-labelledby]').analyze()).violations).toEqual([]);
  });
  test("RLT-50 City Hall hazards keep matched flood date, building-loss units and county radon provenance", async ({ page }) => {
    const { path } = await openFamily(page, true);
    await page.goto(path);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    const rows = panel.locator("dl > div");
    const flood = rows.filter({ has: page.getByText("Flood zone", { exact: true }) });
    await expect(flood).toContainText("FIRM panel: 4207570183G");
    await expect(flood).toContainText("As of 2007-01-17");
    await expect(flood).toContainText("Zone X does not guarantee no flooding");
    await expect(flood.getByRole("link", { name: /^Source:/ })).toHaveAttribute("href", "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28");
    const loss = rows.filter({ has: page.getByText("FEMA building-loss rate in this tract", { exact: true }) });
    await expect(loss).toContainText("about $43 per $100,000 of building value per year");
    await expect(loss).toContainText("As of December 2025");
    await expect(loss).toContainText("not endorsed by FEMA");
    const radon = rows.filter({ has: page.getByText("Radon zone in this county", { exact: true }) });
    await expect(radon).toContainText("Modeled radon potential: Zone 3 in Philadelphia County");
    await expect(radon).toContainText("As of 1993");
    await expect(radon).toContainText("EPA JSON artifact 2024-06");
    await expect(radon).toContainText("EPA recommends testing every home for radon, in every zone");
    const wildfire = rows.filter({ has: page.getByText("Wildfire in this county", { exact: true }) });
    await expect(wildfire).toContainText("Modeled annual burn probability: 0.00767% in this county");
    await expect(wildfire).toContainText("As of 2020–2022");
    await expect(wildfire).toContainText("underlying landscape 2020–2022");
    await expect(wildfire).toContainText("not a home probability");
    await expect(wildfire.getByRole("link", { name: /^Source:/ })).toHaveAttribute("href", "https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030");
    expect(await panel.innerText()).not.toMatch(/ALR_VRA|EAL_VALB|RISK_SCORE|SOVI|RESL/);
  });

  test("RLT-51a City Hall water lists the mapped community system with the service-area caveat", async ({ page }) => {
    const { path } = await openFamily(page, true);
    await page.goto(path);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    const water = panel.locator("dl > div").filter({ has: page.getByText("Water supply", { exact: true }) });
    await expect(water).toContainText("Likely public water: PHILADELPHIA WATER DEPARTMENT (PA1510001)");
    await expect(water).toContainText("Estimated from mapped service areas. Boundaries may be modeled or incomplete; an unmapped public system may serve this home.");
    await expect(water).toContainText("Confirm with the utility or seller.");
    await expect(water).toContainText("As of 2003-01-01");
    await expect(water.getByRole("link", { name: /^Source:/ })).toBeVisible();
    expect(await water.innerText()).not.toMatch(/sewer|septic|population|connections/i);
  });

  test("family sees all national groups and gaps with per-row source, vintage, checked date and follow-up", async ({ page }) => {
    const { path } = await openFamily(page);
    await page.goto(path);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    await expect(panel).toBeVisible();
    for (const group of ["Hazards", "Water and connections", "Parcel and costs", "Schools"]) {
      await expect(panel.getByRole("region", { name: group, exact: true })).toBeVisible();
    }
    for (const label of ["Flood zone", "Special Flood Hazard Area", "FEMA building-loss rate in this tract", "Wildfire in this county", "Radon zone in this county", "Transportation noise map", "Water supply", "Internet providers in this area", "Cell providers in this area", "Parcel ID", "Recorded parcel/building area", "Year built", "Assessor value/type", "Annual property tax/year", "School district", "Official state report card"]) {
      await expect(panel.locator("dt").filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
    }
    const rows = panel.locator("dl > div");
    for (const row of await rows.all()) {
      await expect(row.getByRole("link", { name: /^Source: / })).toHaveCount(1);
      await expect(row).toContainText(/As of |As-of date: Not on file/);
      await expect(row).toContainText(/Checked |Checked: Not on file/);
      await expect(row).toContainText(/Ask|Confirm|Visit|confirm|visit/);
    }
    const flood = rows.filter({ has: page.getByText("Flood zone", { exact: true }) });
    await expect(flood.getByRole("link", { name: /^Source:/ })).toHaveAttribute("href", /^https:\/\/(hazards\.|msc\.)fema\.gov\//);
    const parcel = rows.filter({ has: page.getByText("Parcel ID", { exact: true }) });
    await expect(parcel).toContainText("Not on file");
    await expect(parcel).toContainText("Ask your county assessor or tax collector");
    await expect(parcel.getByRole("link", { name: /^Source:/ })).toHaveAttribute("href", /^https:\/\/(support\.)?regrid\.com\//);
    const schools = panel.getByRole("region", { name: "Schools", exact: true });
    await expect(schools).toContainText("Ask the school district");
    await expect(page.getByRole("region", { name: "Jurisdictions", exact: true }).getByText("School district", { exact: true })).toHaveCount(0);
    expect(await panel.innerText()).not.toMatch(/\blease\b|attempt_id|input_key|geocode_latitude|geocode_longitude|contact the operator/i);
  });

  test("Census school districts appear once with their source and family has no cross-search access", async ({ page }) => {
    const { rich, path } = await openFamily(page, true);
    await page.goto(path);
    const schools = page.getByRole("region", { name: "Schools", exact: true });
    await expect(schools.getByText("Unified official name", { exact: true })).toBeVisible();
    await expect(page.getByText("Unified official name", { exact: true })).toHaveCount(1);
    await expect(schools.getByRole("link", { name: /Source:.*Census/ }).first()).toHaveAttribute("href", "https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html");
    const other = await createSearch(rich.users.family, "Family's separate search");
    if (!other.ok) throw new Error(other.code);
    await page.goto(`/s/${other.searchId}/homes/${rich.homes.dogwood}`);
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Property facts", exact: true })).toHaveCount(0);
  });

  test("phone panel wraps, source links work by keyboard and axe finds no violations", async ({ page }, testInfo) => {
    const { path } = await openFamily(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    await panel.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const sources = panel.getByRole("link", { name: /^Source:/ });
    await sources.first().focus();
    await expect(sources.first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(sources.nth(1)).toBeFocused();
    expect(await sources.nth(1).evaluate(element => getComputedStyle(element).outlineStyle)).not.toBe("none");
    const panelId = await panel.getAttribute("aria-labelledby");
    const axe = await new AxeBuilder({ page }).include(`section[aria-labelledby="${panelId}"]`).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations).toEqual([]);
    await panel.screenshot({ path: testInfo.outputPath("property-facts-phone.png") });
  });

  test("six polls stop at 35 seconds, unresolved rows stop checking and Check again refreshes", async ({ page }) => {
    const { path, rich } = await openFamily(page, true);
    await setupClock(page.clock);
    const attempts = await fixturePolls(page, () => ({ ok: true, value: pending }));
    await page.goto(path);
    await pendingLease(rich.homes.dogwood);
    await page.reload();
    await page.clock.runFor(1000);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    await expect(panel.getByRole("status")).toContainText("Checking public records…");
    let elapsed = 0;
    for (const [index, target] of [3000, 6000, 10000, 20000, 30000, 35000].entries()) {
      await page.clock.runFor(target - elapsed);
      elapsed = target;
      await expect.poll(() => attempts.length).toBe(index + 1);
    }
    await expect(panel.getByRole("status")).not.toContainText("Checking public records…");
    await expect(panel.locator("dd").first()).toContainText("Not on file");
    const again = panel.getByRole("button", { name: "Check again", exact: true });
    await expect(again).toBeVisible();
    await page.clock.runFor(60_000);
    expect(attempts).toHaveLength(6);
    const refreshed = page.waitForResponse(response => response.request().headers().rsc === "1" && !response.request().headers()["next-action"]);
    await again.focus();
    await page.keyboard.press("Enter");
    await refreshed;
    await page.clock.runFor(1000);
    await expect(panel.getByRole("region", { name: "Schools", exact: true })).toBeVisible();
  });

  test("committed terminal facts arrive without refresh and unmount cancels remaining polls", async ({ page }) => {
    const { path, rich } = await openFamily(page, true);
    await setupClock(page.clock);
    const terminal: PropertyFactsDTO = { ...pending, checking: false, groups: [{ ...pending.groups[0], rows: [{ ...pending.groups[0].rows[0], state: "ready", value: "X", asOf: "2007-01-17", checkedAt: "2026-11-12T00:30:00.000Z", area: "Address location from US Census Geocoder; confirm with the source." }] }] };
    const attempts = await fixturePolls(page, () => ({ ok: true, value: terminal }));
    await page.goto(path);
    await pendingLease(rich.homes.dogwood);
    await page.reload();
    await page.clock.runFor(1000);
    await page.clock.runFor(3000);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    await expect(panel.getByText("X", { exact: true })).toBeVisible();
    await expect(panel).toContainText("As of 2007-01-17");
    await expect(panel).toContainText("Checked 2026-11-12");
    await expect(panel).toContainText("Area: Address location from US Census Geocoder");
    await page.clock.runFor(60_000);
    expect(attempts).toHaveLength(1);
    // The existing lease still belongs to the first page; revisit with checking still pending.
    await page.reload();
    await page.clock.runFor(1000);
    await expect(panel.getByRole("status")).toContainText("Checking public records…");
    await page.getByRole("link", { name: "Back to homes", exact: true }).click();
    await page.clock.runFor(1000);
    await expect(panel).toHaveCount(0);
    await page.clock.runFor(60_000);
    expect(attempts).toHaveLength(1);
  });

  test("real read-only polling reveals committed PGlite facts while a detail callback respects the pending lease", async ({ page }) => {
    const { path, rich } = await openFamily(page, true);
    await setupClock(page.clock);
    await page.goto(path);
    const scope = await pendingLease(rich.homes.dogwood);
    const [pendingRow] = await getDb().select().from(propertyFactSources).where(scope);
    await page.reload();
    await page.clock.runFor(1000);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    const row = panel.locator("dl > div").filter({ has: page.getByText("FEMA building-loss rate in this tract", { exact: true }) });
    await expect(row).toContainText("Checking public records…");
    await expect.poll(async () => (await getDb().select().from(propertyFactSources).where(scope))[0]?.attemptId).toBe(pendingRow.attemptId);
    const polls: string[] = [];
    page.on("request", request => { if (request.headers()["next-action"]) polls.push(request.url()); });
    await page.clock.runFor(3000);
    await expect.poll(() => polls.length).toBe(1);
    await expect(row).toContainText("Checking public records…");
    const checkedAt = new Date("2026-11-12T00:30:00.000Z");
    await getDb().update(propertyFactSources).set({
      status: "ready", attemptId: null, leaseUntil: null, checkedAt, expiresAt: new Date(Date.now() + 86_400_000),
      facts: { "nri.buildingLossRate": {
        key: "nri.buildingLossRate", value: 0,
        provenance: { publisher: "FEMA National Risk Index", sourceUrl: "https://www.fema.gov/", sourceRecordId: "42101000500",
          area: { kind: "tract", id: "42101000500", name: null }, period: { value: "2025-12", precision: "month" },
          datasetVersion: "nri-alr-valb-1", modeled: true, retrievedAt: checkedAt.toISOString() },
      } },
    }).where(scope);
    await page.clock.runFor(3000);
    await expect(row).toContainText("about $0 per $100,000 of building value per year");
    await expect(row).toContainText("As of 2025-12");
    await expect(row).toContainText("Checked 2026-11-12");
    await expect(panel.getByRole("status")).not.toContainText("Checking public records…");
    await page.clock.runFor(60_000);
    expect(polls).toHaveLength(2);
    const [committed] = await getDb().select().from(propertyFactSources).where(scope);
    expect(committed.inputKey).toBe(pendingRow.inputKey);
    expect(committed.status).toBe("ready");
  });

  test("real polling rechecks family membership and removes the panel's facts when access is revoked", async ({ page }) => {
    const { path, rich } = await openFamily(page, true);
    await setupClock(page.clock);
    await page.goto(path);
    await pendingLease(rich.homes.dogwood);
    await page.reload();
    await page.clock.runFor(1000);
    const panel = page.getByRole("region", { name: "Property facts", exact: true });
    await expect(panel.locator("dt").first()).toBeVisible();
    await getDb().update(memberships).set({ removedAt: new Date() }).where(and(eq(memberships.searchId, rich.searchId), eq(memberships.userId, rich.users.family)));
    await page.clock.runFor(3000);
    await expect(panel.getByRole("status")).toContainText("Property facts are no longer available.");
    await expect(panel.locator("dt")).toHaveCount(0);
    await expect(panel.getByRole("link", { name: /^Source:/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Check again", exact: true })).toBeVisible();
  });
});
