import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, listingSiteControls } from "../../lib/db/schema";
import { importHomes } from "../../lib/homes/import-list";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { readForMember } from "../../lib/listings/read-for-member";
import { siteOffMessage } from "../../lib/listings/site-controls";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

// docs/specs/listing-feed.md § Pre-beta mitigations (RLT-82a-1): the per-site read switch.
const budget = vi.hoisted(() => ({ reserve: vi.fn() }));
vi.mock("../../lib/rate-limits", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/rate-limits")>(),
  reserveListingRead: budget.reserve,
}));

const zillow = (n: number) => `https://www.zillow.com/homedetails/${n}-Main-St-Austin-TX-78701/${n}_zpid/`;
const redfin = "https://www.redfin.com/TX/Austin/9-Oak-St-78701/home/123456";
const page = `<html><head><title>1 Main St, Austin, TX 78701 | Zillow</title></head><body>$400,000 3 bd 2 ba</body></html>`;

async function setRead(site: "zillow" | "redfin" | "realtor", on: boolean) {
  await getDb().update(listingSiteControls).set({ readEnabled: on, revision: sql`${listingSiteControls.revision} + 1`, updatedAt: new Date() })
    .where(eq(listingSiteControls.siteKey, site));
}

describe("docs/specs/listing-feed.md", () => {
  let member: { userId: string };
  let searchId: string;
  beforeEach(async () => {
    await resetApp();
    member = { userId: (await insertUser("site-switch@example.com")).id };
    const search = await createSearch(member.userId, "Switch");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    budget.reserve.mockReset().mockResolvedValue({ ok: true });
  });
  afterEach(async () => {
    for (const site of ["zillow", "redfin", "realtor"] as const) await setRead(site, true);
  });

  it("Disabled site makes no request; uncovered candidates retain CI admission", async () => {
    // The migration seeds all three sites enabled, so applying it changes nothing.
    const seeded = await getDb().select().from(listingSiteControls);
    expect(seeded.map(row => [row.siteKey, row.readEnabled, row.displayEnabled]).sort()).toEqual([
      ["realtor", true, true], ["redfin", true, true], ["zillow", true, true],
    ]);

    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>(async () => new Response(page, { status: 200, headers: { "content-type": "text/html" } }));
    const off = await readForMember(member, { kind: "listing", url: zillow(1) }, transport);
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled(); // a policy denial costs no read unit
    // The address still comes from the link, with the site-off notice; nothing from the page.
    expect(off).toMatchObject({ ok: true, fetched: true, notice: siteOffMessage("zillow", true), facts: { addressLine: "1 Main St", city: "Austin" }, photoUrls: [], imageUrl: null });

    // Another site keeps the usual admission: one reserved unit, one request.
    await readForMember(member, { kind: "listing", url: redfin }, transport);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("a container read on a disabled site makes no request", async () => {
    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>();
    expect(await readForMember(member, { kind: "container", url: "https://www.zillow.com/homes/Austin-TX_rb/" }, transport)).toEqual({ ok: false, reason: "site_off" });
    expect(transport).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it("a site switched off during the read discards the page", async () => {
    const transport = vi.fn<typeof fetch>(async () => {
      await setRead("zillow", false);
      return new Response(page, { status: 200, headers: { "content-type": "text/html" } });
    });
    const read = await readForMember(member, { kind: "listing", url: zillow(1) }, transport);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(read).toMatchObject({ ok: true, fetched: true, notice: siteOffMessage("zillow", true), photoUrls: [] });
    expect(read).not.toHaveProperty("facts.priceCents");
  });

  it("fails closed when the control is missing or cannot be read", async () => {
    await getDb().delete(listingSiteControls).where(eq(listingSiteControls.siteKey, "zillow"));
    try {
      const transport = vi.fn<typeof fetch>();
      expect(await readForMember(member, { kind: "listing", url: zillow(1) }, transport)).toMatchObject({ ok: true, notice: siteOffMessage("zillow", true) });
      expect(transport).not.toHaveBeenCalled();
    } finally {
      await getDb().insert(listingSiteControls).values({ siteKey: "zillow", readEnabled: true, displayEnabled: true }).onConflictDoNothing();
    }
  });

  it("backfill leaves a disabled site's homes as candidates and does not count them as tried", async () => {
    await setRead("zillow", false);
    const imported = await importHomes(member.userId, searchId, zillow(5), vi.fn<typeof fetch>());
    expect(imported).toMatchObject({ ok: true, added: 1 });
    const [home] = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
    const transport = vi.fn<typeof fetch>();
    expect(await refreshListingPhotos(member.userId, searchId, home.id, transport)).toEqual({ ok: true, found: false, attempted: false });
    expect(transport).not.toHaveBeenCalled();
    const [after] = await getDb().select({ photos: homes.listingPhotoUrls }).from(homes).where(eq(homes.id, home.id));
    expect(after.photos).toBeNull();
  });

  it("a bulk import skips reading the disabled site without stopping the other sites", async () => {
    await setRead("zillow", false);
    const transport = vi.fn<typeof fetch>(async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }));
    const result = await importHomes(member.userId, searchId, `${zillow(7)}\n${redfin}`, transport);
    expect(result).toMatchObject({ ok: true, added: 2 });
    expect(result).not.toHaveProperty("limit");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(budget.reserve).toHaveBeenCalledTimes(1);
  });
});
