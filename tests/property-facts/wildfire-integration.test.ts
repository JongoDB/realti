import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { getDb } from "../../lib/db/client";
import { homes, propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { emptyFacts } from "../../lib/jurisdictions/model";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { DAY, nationalSources, wildfireManifest } from "../../lib/property-facts/sources";
import { hasForbiddenKeys } from "../../lib/property-facts/model";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse(wildfireManifest.verifiedAt) + DAY;
const wildfire = nationalSources.find(source => source.id === "usfs.wildfire")!;
const offlineFetch: typeof fetch = async () => { throw new Error("offline_wildfire_must_not_fetch"); };

describe("docs/specs/property-facts.md — wildfire uses the existing panel and storage", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp(); actor = (await insertUser("wildfire@example.com")).id;
    const search = await createSearch(actor, "Wildfire"); if (!search.ok) throw new Error(search.code); searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/wildfire", facts: publicAddress }); if (!home.ok) throw new Error(home.code); homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch() });
    await getDb().update(homes).set({ geocodeLatitude: null, geocodeLongitude: null }).where(eq(homes.id, homeId));
  });
  async function read(now = NOW) {
    const result = await readHomeFacts(actor, searchId, homeId, { now }); if (!result.ok) throw new Error(result.code);
    const row = result.value.groups.flatMap(group => group.rows).find(row => row.key === "wildfire.burnProbability")!;
    return { dto: result.value, row };
  }
  it.each(["known", "DC blank", "absent"])("%s county retains source, dates, insurance follow-up and overdue check", async kind => {
    if (kind !== "known") await getDb().update(homes).set({ ...emptyFacts, ...(kind === "DC blank"
      ? { jurisdictionState: "DC", stateFips: "11", countyFips: "11001", countyName: "District of Columbia" }
      : { jurisdictionState: "PA", stateFips: "42", countyFips: "42999", countyName: "Unknown county" }) }).where(eq(homes.id, homeId));
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW, fetchImpl: offlineFetch, sources: [wildfire] });
    const { dto, row } = await read(NOW + 91 * DAY);
    expect(row).toMatchObject({
      value: kind === "known" ? "Modeled annual burn probability: 0.00767% in this county" : null,
      asOf: kind === "known" ? "2026-06-15" : null,
      checkedAt: kind === "known" ? wildfireManifest.verifiedAt : new Date(NOW).toISOString(),
      source: { label: "US Forest Service", url: wildfire.sourceUrl }, followUp: "Ask your insurance agent.",
    });
    expect(row.note).toContain("underlying landscape 2020–2022");
    expect(row.note).toContain("Source check overdue");
    const stored = await getDb().select().from(propertyFactSources);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ sourceId: wildfire.id, status: kind === "known" ? "ready" : "missing" });
    expect(hasForbiddenKeys(stored[0].facts)).toBe(false);
    expect(hasForbiddenKeys(dto)).toBe(false);
    const html = renderToStaticMarkup(createElement(PropertyFactsPanel, { value: dto, searchId, homeId }));
    expect(html).toContain("Source: US Forest Service");
    expect(html).toContain("Ask your insurance agent");
    expect(html).not.toMatch(/RPS_MEAN|BP_NATIONAL_RANK|TOTAL_HOUSING|TOTAL_BUILDINGS/);
    if (kind !== "known") expect(html).toContain("Not on file");
    else expect(row.note).toContain("not a home probability");
  });
  it("a corrupt dataset refresh keeps prior success and dates through the shared cooldown", async () => {
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW, fetchImpl: offlineFetch, sources: [wildfire] });
    await ensureHomeFacts(actor, searchId, homeId, { now: () => NOW + 91 * DAY, fetchImpl: offlineFetch, sources: [wildfire], datasets: async () => ({ corrupt: true }) });
    const [stored] = await getDb().select().from(propertyFactSources);
    expect(stored).toMatchObject({ status: "unavailable", reason: "bad_response", retryAfter: new Date(NOW + 92 * DAY) });
    const { row } = await read(NOW + 91 * DAY);
    expect(row).toMatchObject({ value: "Modeled annual burn probability: 0.00767% in this county", asOf: "2026-06-15", checkedAt: wildfireManifest.verifiedAt });
    expect(row.note).toContain("Update unavailable; showing previously checked data");
  });
});
