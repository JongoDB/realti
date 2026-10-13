import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import SearchPage from "../../app/s/[searchId]/page";
import { postalIdentity, samePostalHome } from "../../lib/listings/address-match";
import { emptyHomesList, noHomesMatch } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { homes, memberships, user } from "../../lib/db/schema";
import { deleteHome, getHome, listHomes, saveHome, updateHome } from "../../lib/homes/commands";
import { shortDate } from "../../lib/homes/detail-view";
import { matchesHomeFilters } from "../../lib/homes/filter-list";
import { addedLine, groupHomes, nyCalendarDate } from "../../lib/homes/group-list";
import { importHomes, listAddedCopy } from "../../lib/homes/import-list";
import { removeMember } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

describe("docs/specs/home-list.md", () => {
  it("filters a home as the search text changes", () => {
    const row = {
      addressLine: "10 Main St",
      city: "Austin",
      state: "TX",
      zip: "78701",
      status: "active",
      propertyType: "single_family",
      source: "zillow",
      displayHost: "zillow.com",
      beds: 4,
      baths: 2,
      priceCents: 20_000_000,
      matchOverall: "unevaluated",
      myVote: null as null,
      addedByUserId: "u1",
      addedByName: "Ada Buyer",
      createdAt: "2026-03-01T04:30:00.000Z",
    };
    expect(matchesHomeFilters(row, { q: "main" })).toBe(true);
    expect(matchesHomeFilters(row, { q: "zzzz" })).toBe(false);
    expect(matchesHomeFilters(row, { q: "For sale" })).toBe(true);
  });

  it("matches a postal home when the street and city match", () => {
    const main = postalIdentity("10 Main Street", "Austin", "78701");
    const unit = postalIdentity("10 Main St Apt 4", "austin", "78701-1234");
    const otherNumber = postalIdentity("11 Main St", "Austin", "78701");
    const otherZip = postalIdentity("10 Main St", "Austin", "78702");
    const missingZip = postalIdentity("10 Main St", "Austin", null);
    expect(main).toEqual({ number: "10", street: "main", city: "austin", zip: "78701" });
    expect(unit && main && samePostalHome(main, unit)).toBe(true);
    expect(otherNumber && main && samePostalHome(main, otherNumber)).toBe(false);
    expect(otherZip && main && samePostalHome(main, otherZip)).toBe(false);
    expect(missingZip && main && samePostalHome(main, missingZip)).toBe(true);
    expect(postalIdentity("Main St", "Austin", "78701")).toBeNull();
    expect(nyCalendarDate(new Date("2026-03-01T04:30:00.000Z"))).toBe("2026-02-28");
    expect(
      listAddedCopy({ added: 2, already: 1, fromLink: 0, unread: true, skipped: 3 }),
    ).toBe("2 added. 1 already saved. 0 from the link. The listing site did not return the page. 3 skipped.");
  });

  it("groups every home once, in first-seen order", () => {
    const rows = [
      home("a", { city: "Austin", addedByUserId: "u1", addedByName: "Ada", source: "zillow", status: "active", propertyType: "condo" }),
      home("b", { city: "Austin", addedByUserId: "u2", addedByName: "Bea", source: "redfin", status: null, propertyType: null }),
      home("c", { city: null, addedByUserId: "u1", addedByName: "Ada", source: "other", displayHost: "example.com", status: null, propertyType: null }),
    ];
    expect(groupHomes(rows, "pile").flatMap((group) => group.homes).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(groupHomes(rows, "city").map((group) => group.title)).toEqual(["Austin", "City not entered"]);
    expect(groupHomes(rows, "added").map((group) => [group.title, group.homes.map((item) => item.id)])).toEqual([
      ["Ada", ["a", "c"]],
      ["Bea", ["b"]],
    ]);
    expect(groupHomes(rows, "status").map((group) => group.title)).toEqual(["For sale", "Status not entered"]);
    expect(groupHomes(rows, "type").map((group) => group.title)).toEqual(["Condo", "Type not entered"]);
    expect(groupHomes(rows, "site").map((group) => group.title)).toEqual(["Zillow", "Redfin", "example.com"]);
  });

  describe("saved homes", () => {
    let buyerId: string;
    let partnerId: string;
    let familyId: string;
    let realtorId: string;
    let searchId: string;

    beforeEach(async () => {
      await resetApp();
      const buyer = await insertUser("buyer-list@example.com");
      const partner = await insertUser("partner-list@example.com");
      const family = await insertUser("family-list@example.com");
      const realtor = await insertUser("realtor-list@example.com");
      const created = await createSearch(buyer.id, "List");
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("search");
      buyerId = buyer.id;
      partnerId = partner.id;
      familyId = family.id;
      realtorId = realtor.id;
      searchId = created.searchId;
      await getDb().update(user).set({ name: "Ada Buyer" }).where(eq(user.id, buyerId));
      await getDb().update(user).set({ name: "Bea Partner" }).where(eq(user.id, partnerId));
      await getDb().insert(memberships).values([
        { searchId, userId: partnerId, role: "partner" },
        { searchId, userId: familyId, role: "family" },
        { searchId, userId: realtorId, role: "realtor" },
      ]);
    });

    async function save(actor: string, url: string, facts?: Parameters<typeof saveHome>[2]["facts"]) {
      const saved = await saveHome(actor, searchId, { url, facts });
      expect(saved.ok).toBe(true);
      if (!saved.ok) throw new Error("save");
      return saved.homeId;
    }

    it("lets every member add a home and rejects the same postal home", async () => {
      const first = await save(buyerId, "https://example.com/a", {
        addressLine: "10 Main Street",
        city: "Austin",
        state: "TX",
        zip: "78701",
        priceCents: 10_000_000,
      });
      expect(
        await saveHome(buyerId, searchId, {
          url: "https://example.com/b",
          facts: { addressLine: "10 Main St Apt 4", city: "austin", zip: "78701-1234", priceCents: 500 },
        }),
      ).toEqual({ ok: false, code: "duplicate_home", homeId: first });
      const kept = await getHome(buyerId, searchId, first);
      expect(kept.ok).toBe(true);
      if (!kept.ok) return;
      expect(kept.home.facts.priceCents).toBe(10_000_000);
      expect(kept.home.attribution).toBeNull();

      const second = await save(buyerId, "https://example.com/c", {
        addressLine: "11 Main St",
        city: "Austin",
        zip: "78701",
      });
      expect(second).not.toBe(first);
      const otherZip = await save(buyerId, "https://example.com/d", {
        addressLine: "12 Oak Ave",
        city: "Austin",
        zip: "78702",
      });
      const differentZip = await save(buyerId, "https://example.com/e", {
        addressLine: "12 Oak Avenue",
        city: "Austin",
        zip: "78703",
      });
      const missingZip = await saveHome(buyerId, searchId, {
        url: "https://example.com/f",
        facts: { addressLine: "12 Oak Ave", city: "Austin" },
      });
      expect(missingZip.ok).toBe(false);
      if (missingZip.ok || missingZip.code !== "duplicate_home") throw new Error("duplicate");
      expect([otherZip, differentZip]).toContain(missingZip.homeId);

      const bare = await save(buyerId, "https://example.com/g");
      const alsoBare = await save(buyerId, "https://example.com/h");
      expect(bare).not.toBe(alsoBare);

      const listed = await save(buyerId, "https://www.zillow.com/homedetails/10-Main-St-Austin-TX-78701/9_zpid/", {
        priceCents: 42,
      });
      expect(
        await saveHome(partnerId, searchId, {
          url: "https://www.zillow.com/homedetails/Other-Path/9_zpid/",
          facts: { priceCents: 99 },
        }),
      ).toEqual({ ok: false, code: "duplicate_home", homeId: listed });
      const price = await getHome(buyerId, searchId, listed);
      expect(price.ok && price.home.facts.priceCents).toBe(42);

      const familyHome = await save(familyId, "https://example.com/family");
      expect(await updateHome(familyId, searchId, familyHome, { city: "Nope" })).toEqual({
        ok: false,
        code: "forbidden",
      });
      expect(await deleteHome(familyId, searchId, familyHome)).toEqual({ ok: false, code: "forbidden" });
      const realtorHome = await save(realtorId, "https://example.com/realtor", { city: "Kept", state: "TX" });
      expect(await updateHome(realtorId, searchId, realtorHome, { city: "Nope" })).toEqual({
        ok: false,
        code: "forbidden",
      });
      expect(await deleteHome(realtorId, searchId, realtorHome)).toEqual({ ok: false, code: "forbidden" });
    });

    it("filters by address, saver, baths, and the New York calendar date", async () => {
      const early = await save(buyerId, "https://example.com/early", {
        addressLine: "10 Main St",
        city: "Austin",
        baths: 2,
        propertyType: "condo",
        status: "active",
      });
      await getDb()
        .update(homes)
        .set({ createdAt: new Date("2026-03-01T04:30:00.000Z") })
        .where(eq(homes.id, early));
      const later = await save(partnerId, "https://www.zillow.com/homedetails/20-Pine-St-Dallas-TX-75201/2_zpid/", {
        addressLine: "20 Pine St",
        city: "Dallas",
        baths: null,
      });
      const listed = await listHomes(buyerId, searchId, { q: "MAIN" });
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.homes.map((item) => item.id)).toEqual([early]);
      expect(listed.savers.map((saver) => saver.name)).toEqual(["Bea Partner", "Ada Buyer"]);

      const byPartner = await listHomes(buyerId, searchId, { addedBy: partnerId });
      expect(byPartner.ok && byPartner.homes.map((item) => item.id)).toEqual([later]);
      const baths = await listHomes(buyerId, searchId, { minBaths: 2 });
      expect(baths.ok && baths.homes.map((item) => item.id)).toEqual([early]);
      const site = await listHomes(buyerId, searchId, { site: "zillow" });
      expect(site.ok && site.homes.map((item) => item.id)).toEqual([later]);
      const through = await listHomes(buyerId, searchId, { addedThrough: "2026-02-28" });
      expect(through.ok && through.homes.map((item) => item.id)).toEqual([early]);
      const after = await listHomes(buyerId, searchId, { addedFrom: "2026-03-01" });
      expect(after.ok && after.homes.map((item) => item.id)).toEqual([later]);

      expect(await listHomes(buyerId, searchId, { addedBy: "not-a-uuid" })).toEqual({
        ok: false,
        code: "validation",
      });
      expect(await listHomes(buyerId, searchId, { addedFrom: "2026-02-31" })).toEqual({
        ok: false,
        code: "validation",
      });
      expect(await listHomes(buyerId, searchId, { group: "nope" })).toEqual({ ok: false, code: "validation" });

      expect(await removeMember(buyerId, searchId, partnerId)).toMatchObject({ ok: true });
      const removed = await listHomes(buyerId, searchId);
      expect(removed.ok).toBe(true);
      if (!removed.ok) return;
      const partnerHome = removed.homes.find((item) => item.id === later);
      expect(partnerHome?.formerMember).toBe(true);
      expect(partnerHome?.addedByName).toBe("Bea Partner");
    });

    it("shows who added a home, and says when nothing matches", async () => {
      const { mailer } = await resetApp();
      const session = await signIn("screen-list@example.com", mailer);
      const created = await createSearch(session.userId, "Screen");
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      await getDb().update(user).set({ name: "Ada Buyer" }).where(eq(user.id, session.userId));
      const empty = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(empty).toContain(emptyHomesList);
      expect(empty).toContain("Search homes");
      expect(empty).toContain("Filters");
      expect(empty).toContain('<details class="filter-menu">');
      expect(empty).not.toContain("<details open");
      expect(empty).not.toContain("Show homes");
      expect(empty).not.toContain('method="get"');
      expect(empty).not.toContain("Expand homes");
      const saved = await saveHome(session.userId, created.searchId, {
        url: "https://example.com/screen",
        facts: { addressLine: "10 Main St", city: "Austin", state: "TX", priceCents: 20_000_000 },
      });
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      await getDb()
        .update(homes)
        .set({ createdAt: new Date("2026-03-01T04:30:00.000Z") })
        .where(eq(homes.id, saved.homeId));
      const loaded = await listHomes(session.userId, created.searchId);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;
      const line = addedLine("Ada Buyer", false, loaded.homes[0]?.createdAt ?? "");
      const list = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({ list: "2 added. 0 already saved." }),
        }),
      );
      expect(list).toContain(line);
      expect(list).toContain("2 added. 0 already saved.");
      expect(list).toContain("Search homes");
      expect(list).toContain('<details class="filter-menu">');
      expect(list).not.toContain("Show homes");
      const detail = renderToStaticMarkup(
        await HomeDetailPage({
          params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
          searchParams: Promise.resolve({}),
        }),
      );
      // The home page says it in the header: "Added by <name> on <date>", in New York time.
      const added = detailCopy.addedBy("Ada Buyer", shortDate(loaded.homes[0]?.createdAt ?? ""), false);
      expect(added).toMatch(/^Added by Ada Buyer on Feb 28(, 2026)?$/);
      expect(textContent(detail)).toContain(added);

      const missed = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({ q: "zzzz" }),
        }),
      );
      expect(missed).toContain(noHomesMatch);
      expect(missed).toContain("Search homes");
      expect(missed).toContain('value="zzzz"');
      expect(missed).not.toContain("Show homes");
      expect(missed).not.toContain("10 Main St");

      const priced = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({ maxPrice: "150,000", group: "city" }),
        }),
      );
      expect(priced).toContain(noHomesMatch);

      const grouped = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({ group: "city" }),
        }),
      );
      expect(grouped).toContain("<h2>Austin</h2>");
    });

    it("shows each home's facts and starts the home closed", async () => {
      const { mailer } = await resetApp();
      const session = await signIn("fold-list@example.com", mailer);
      const created = await createSearch(session.userId, "Fold");
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      await getDb().update(user).set({ name: "Ada Buyer" }).where(eq(user.id, session.userId));
      const bare = await saveHome(session.userId, created.searchId, {
        url: "https://example.com/bare",
        facts: { addressLine: "9 Bare Ln" },
      });
      const saved = await saveHome(session.userId, created.searchId, {
        url: "https://www.zillow.com/homedetails/10-Main-St-Austin-TX-78701/1_zpid/",
        facts: {
          addressLine: "10 Main St",
          city: "Austin",
          state: "TX",
          zip: "78701",
          priceCents: 20_000_000,
          beds: 4,
          baths: 2,
          sqft: 1800,
          lotSqft: 43560,
          propertyType: "single_family",
          status: "active",
        },
      });
      expect(bare.ok && saved.ok).toBe(true);
      const loaded = await listHomes(session.userId, created.searchId);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;
      const line = addedLine("Ada Buyer", false, loaded.homes[0]?.createdAt ?? "");
      const list = renderToStaticMarkup(
        await SearchPage({
          params: Promise.resolve({ searchId: created.searchId }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(list).toContain('<details class="home-fold">');
      expect(list).toContain('<details class="filter-menu">');
      expect(list).not.toContain("<details open");
      expect(list).toContain("Expand homes");
      expect(list).toContain("Collapse homes");
      expect(list).toContain("Search homes");
      expect(list).not.toContain("Show homes");
      const summaries = list
        .split('<details class="home-fold">')
        .slice(1)
        .map((part) => part.slice(part.indexOf("<summary>"), part.indexOf("</summary>")));
      expect(summaries).toHaveLength(2);
      for (const summary of summaries) expect(summary).not.toContain("<a");
      const open = summaries.find((summary) => summary.includes("10 Main St, Austin, TX 78701"));
      expect(open).toBeTruthy();
      expect(open).toContain("$200,000");
      expect(open).toContain(line);
      expect(list).toContain("Status For sale");
      expect(list).toContain("Type Single family");
      expect(list).toContain("Site Zillow");
      expect(list).toContain("City Austin");
      expect(list).toContain("State TX");
      expect(list).toContain("ZIP 78701");
      expect(list).toContain("Beds 4");
      expect(list).toContain("Baths 2");
      expect(list).toContain("Sqft 1800");
      expect(list).toContain("Acres 1");
      expect(list).toContain("You haven't voted");
      expect(list).toContain("Match Not scored");
      expect(list).toContain("View on Zillow");
      expect(list).toContain("Open home");
      expect(list).not.toContain("Status active");
      expect(list).toContain("Status not entered");
      expect(list).toContain("Type not entered");
      expect(list).toContain("City not entered");
      expect(list).toContain("State not entered");
      expect(list).toContain("ZIP not entered");
      expect(list).toContain("Beds not entered");
      expect(list).toContain("Baths not entered");
      expect(list).toContain("Sqft not entered");
      expect(list).toContain("Lot not entered");
      expect(list).toContain("Price not entered");
      expect(list).toContain("Site example.com");
    });
  });

  describe("a pasted list", () => {
    let buyerId: string;
    let searchId: string;

    beforeEach(async () => {
      await resetApp();
      const buyer = await insertUser("import-list@example.com");
      const created = await createSearch(buyer.id, "Import");
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("search");
      buyerId = buyer.id;
      searchId = created.searchId;
    });

    it("skips a saved link and saves the other without a listing read", async () => {
      const fetchImpl = vi.fn();
      const first = await saveHome(buyerId, searchId, { url: "https://example.com/one" });
      expect(first.ok).toBe(true);
      const result = await importHomes(
        buyerId,
        searchId,
        "note\nhttps://example.com/one).\nhttps://example.com/two",
        fetchImpl,
      );
      expect(result).toMatchObject({ ok: true, added: 1, already: 1, skipped: 1, fromLink: 0, unread: false });
      expect(fetchImpl).not.toHaveBeenCalled();
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      expect(rows).toHaveLength(2);
    });

    it("reads three listing pages and stores the fourth address from the link", async () => {
      const fetchImpl = vi.fn(async () => new Response("<html></html>", { status: 200 }));
      const urls = [1, 2, 3].map(
        (id) => `https://www.zillow.com/homedetails/${id}0-Main-St-Austin-TX-78701/${id}_zpid/`,
      );
      urls.push("https://www.zillow.com/homedetails/40-Oak-Ave-Austin-TX-78702/4_zpid/");
      const result = await importHomes(buyerId, searchId, urls.join("\n"), fetchImpl);
      expect(result).toMatchObject({ ok: true, added: 4, already: 0, fromLink: 1, unread: true, skipped: 0 });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      const fourth = rows.find((row) => row.canonicalUrl.includes("40-Oak-Ave"));
      expect(fourth?.addressLine).toBe("40 Oak Ave");
      expect(fourth?.city).toBe("Austin");
      expect(fourth?.zip).toBe("78702");
      expect(rows.filter((row) => row.addressLine == null)).toHaveLength(3);
    });

    it("reads one page of links and does not save that page", async () => {
      const first = "https://www.zillow.com/homedetails/10-Main-St-Austin-TX-78701/1_zpid/";
      const second = "https://www.zillow.com/homedetails/20-Pine-St-Austin-TX-78701/2_zpid/";
      const html = `<a href="${first}">one</a><a href="https://www.redfin.com/TX/Austin/11-Other-St-78701/home/2">off</a><a href="${second}">two</a>`;
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const href = input instanceof URL ? input.href : String(input);
        const body = href.includes("favorites") ? html : "<html></html>";
        return new Response(body, { status: 200 });
      });
      const result = await importHomes(buyerId, searchId, "https://www.zillow.com/myzillow/favorites", fetchImpl);
      expect(result).toMatchObject({ ok: true, added: 2, unread: true });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      expect(rows.map((row) => row.canonicalUrl).join(" ")).not.toContain("favorites");
      expect(rows).toHaveLength(2);
    });

    it("does not save a page of links the listing site refused", async () => {
      const fetchImpl = vi.fn(async () => new Response("no", { status: 403 }));
      const result = await importHomes(buyerId, searchId, "https://www.zillow.com/myzillow/favorites", fetchImpl);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.added).toBe(0);
      expect(result.unread).toBe(true);
      expect(result.copy).toContain("The listing site did not return the page");
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      expect(rows).toHaveLength(0);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("rejects an empty paste and a paste over 40 links", async () => {
      const tooMany = Array.from({ length: 41 }, (_, index) => `https://example.com/h/${index}`).join("\n");
      expect(await importHomes(buyerId, searchId, tooMany)).toEqual({ ok: false, code: "validation" });
      expect(await importHomes(buyerId, searchId, "not a link")).toEqual({ ok: false, code: "validation" });
    });

    it("stops at the home cap after reporting homes already added", async () => {
      for (let index = 0; index < 200; index += 1) {
        await getDb().insert(homes).values({
          searchId,
          source: "other",
          sourceUrl: `https://example.com/cap/${index}`,
          canonicalUrl: `https://example.com/cap/${index}`,
          fieldProvenance: {},
          savedByUserId: buyerId,
        });
      }
      expect(await importHomes(buyerId, searchId, "https://example.com/cap/new")).toEqual({
        ok: false,
        code: "home_cap",
      });

      await getDb().delete(homes).where(eq(homes.canonicalUrl, "https://example.com/cap/199"));
      const room = await importHomes(
        buyerId,
        searchId,
        "https://example.com/cap/fresh-1\nhttps://example.com/cap/fresh-2",
      );
      expect(room).toMatchObject({ ok: true, added: 1, already: 0 });
      const rows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
      expect(rows).toHaveLength(200);
    });
  });
});

function home(
  id: string,
  patch: Partial<{
    city: string | null;
    status: string | null;
    propertyType: string | null;
    source: "zillow" | "redfin" | "realtor" | "other";
    displayHost: string;
    addedByUserId: string;
    addedByName: string;
  }>,
) {
  return {
    id,
    city: patch.city ?? null,
    status: patch.status ?? null,
    propertyType: patch.propertyType ?? null,
    source: patch.source ?? "other",
    displayHost: patch.displayHost ?? "example.com",
    addedByUserId: patch.addedByUserId ?? "u",
    addedByName: patch.addedByName ?? "Ada",
  };
}
