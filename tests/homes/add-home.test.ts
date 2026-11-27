import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import EditHomePage from "../../app/s/[searchId]/homes/[homeId]/edit/page";
import { importHomesAction, saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { FactRows } from "../../app/s/[searchId]/homes/fact-fields";
import { emptyFacts, factsFromRead, type FactValues } from "../../app/s/[searchId]/homes/fact-values";
import AddHomePage from "../../app/s/[searchId]/homes/new/page";
import { addCopy } from "../../lib/copy/add";
import { getDb } from "../../lib/db/client";
import { homes, memberships, user } from "../../lib/db/schema";
import { errorMessage } from "../../lib/errors";
import { getHome, saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { decode, elements, textContent } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const brantley = "https://www.zillow.com/homedetails/2210-Brantley-Rd-China-Grove-NC-28023/54998877_zpid/";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

async function buyerSearch() {
  const { mailer } = await resetApp();
  const { userId } = await signIn("buyer@example.com", mailer);
  const created = await createSearch(userId, "Lake Norman search");
  if (!created.ok) throw new Error(created.code);
  return { userId, searchId: created.searchId };
}

async function addMember(searchId: string, email: string, name: string, role: "partner" | "family" | "realtor") {
  const added = await insertUser(email);
  await getDb().update(user).set({ name }).where(eq(user.id, added.id));
  await getDb().insert(memberships).values({ searchId, userId: added.id, role });
  return added.id;
}

// Hidden inputs by name. elements() needs a closing tag, which <input> doesn't have.
function hiddenFields(html: string) {
  const found: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<input\b[^>]*>/g)) {
    if (!/\stype="hidden"/.test(tag)) continue;
    const name = tag.match(/\sname="([^"]*)"/)?.[1];
    if (name) found[name] = decode(tag.match(/\svalue="([^"]*)"/)?.[1] ?? "");
  }
  return found;
}

function renderRows(values: FactValues, extra: Partial<Parameters<typeof FactRows>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(FactRows, {
      values,
      onChange: () => {},
      ...extra,
    }),
  );
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("names on the Add home bar", () => {
    // Name lists use a serial comma everywhere (lib/names.ts listNames, tests/ui/names.test.ts).
    it("lists the other members with a serial comma", () => {
      expect(addCopy.willSee(["Pat"])).toBe("Pat will see it on the list.");
      expect(addCopy.willSee(["Pat", "Rae", "Gran"])).toBe("Pat, Rae, and Gran will see it on the list.");
    });
  });

  describe("saveHomeAction", () => {
    let searchId: string;
    let userId: string;
    beforeEach(async () => {
      ({ searchId, userId } = await buyerSearch());
    });

    it("returns a validation result for a bad field and writes nothing", async () => {
      const result = await saveHomeAction(null, form({ searchId, url: "https://example.com/listing/1", price: "10.999" }));
      expect(result).toEqual({ ok: false, code: "validation", field: "price" });
      expect(await getDb().select().from(homes)).toHaveLength(0);
    });

    it("returns a link problem on the link field", async () => {
      expect(await saveHomeAction(null, form({ searchId, url: "" }))).toEqual({
        ok: false,
        code: "invalid_url",
        field: "url",
      });
      expect(await saveHomeAction(null, form({ searchId, url: "http://www.zillow.com/homedetails/1_zpid/" }))).toEqual({
        ok: false,
        code: "https_required",
        field: "url",
      });
    });

    it("saves the facts and returns the new home", async () => {
      const result = await saveHomeAction(
        null,
        form({ searchId, url: brantley, price: "439,900", beds: "3", baths: "2", sqft: "1860", lotSqft: "52272", stories: "1" }),
      );
      expect(result).toMatchObject({ ok: true });
      if (!result?.ok) return;
      const loaded = await getHome(userId, searchId, result.homeId);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;
      expect(loaded.home.facts).toMatchObject({ priceCents: 43_990_000, beds: 3, baths: 2, sqft: 1860, lotSqft: 52_272 });
      expect(loaded.home.traits.stories).toBe(1);
    });

    it("returns the existing home on a duplicate and leaves it unchanged", async () => {
      const first = await saveHomeAction(null, form({ searchId, url: brantley, city: "Keep" }));
      if (!first?.ok) throw new Error("first save failed");
      const again = await saveHomeAction(
        null,
        form({ searchId, url: "https://www.zillow.com/homedetails/2210-Brantley-Rd/54998877_ZPID/", city: "Overwrite" }),
      );
      expect(again).toEqual({ ok: false, code: "duplicate_home", homeId: first.homeId });
      const loaded = await getHome(userId, searchId, first.homeId);
      expect(loaded.ok && loaded.home.facts.city).toBe("Keep");
    });
  });

  describe("importHomesAction", () => {
    it("returns validation for an empty paste and the list link with its counts on success", async () => {
      const { searchId } = await buyerSearch();
      expect(await importHomesAction(null, form({ searchId, links: "   " }))).toEqual({ ok: false, code: "validation" });
      const result = await importHomesAction(
        null,
        form({ searchId, links: "https://example.com/listing/a\nhttps://example.com/listing/b\nnot a link" }),
      );
      expect(result).toEqual({
        ok: true,
        href: `/s/${searchId}?list=${encodeURIComponent("2 added. 0 already saved. 0 from the link. 1 skipped.")}`,
      });
      expect(await getDb().select().from(homes)).toHaveLength(2);
    });
  });

  describe("updateHomeAction", () => {
    it("returns a validation result on the field and the home on success", async () => {
      const { userId, searchId } = await buyerSearch();
      const saved = await saveHome(userId, searchId, { url: brantley, facts: { beds: 3 } });
      if (!saved.ok) throw new Error(saved.code);
      expect(await updateHomeAction(null, form({ searchId, homeId: saved.homeId, beds: "three" }))).toEqual({
        ok: false,
        code: "validation",
        field: "beds",
      });
      expect(await updateHomeAction(null, form({ searchId, homeId: saved.homeId, beds: "4" }))).toEqual({
        ok: true,
        homeId: saved.homeId,
      });
      const loaded = await getHome(userId, searchId, saved.homeId);
      expect(loaded.ok && loaded.home.facts.beds).toBe(4);
    });
  });

  describe("Add home page", () => {
    it("starts with the link field, no facts, and the bulk link, outside the legacy styles", async () => {
      const { searchId } = await buyerSearch();
      await addMember(searchId, "partner@example.com", "Pat Lee", "partner");
      await addMember(searchId, "family@example.com", "Gran", "family");
      await addMember(searchId, "realtor@example.com", "Rae Moss", "realtor");
      const html = renderToStaticMarkup(await AddHomePage({ params: Promise.resolve({ searchId }) }));
      const text = textContent(html);

      expect(html).not.toContain("legacy");
      expect(elements(html, "h1").map((h1) => h1.text)).toEqual(["Add home"]);
      const close = elements(html, "a").find((link) => link.name === "Close");
      expect(close?.attrs.href).toBe(`/s/${searchId}`);
      expect(html).toContain('for="listing-link"');
      expect(html).toContain('id="listing-link"');
      expect(text).toContain("Listing link");
      expect(text).toContain(addCopy.linkHelper);
      expect(elements(html, "button").map((button) => button.name)).toEqual(
        expect.arrayContaining(["Enter facts by hand", "Paste a list of links", "Add home"]),
      );
      expect(text).toContain("Adding several homes? Paste a list of links");
      // Partner, realtor, then family, as in the mockup.
      expect(text).toContain("Pat, Rae, and Gran will see it on the list.");
      // Nothing to add yet: the button stays focusable but unavailable, and says what it needs.
      const add = elements(html, "button").find((button) => button.name === "Add home");
      expect(add?.attrs["aria-disabled"]).toBe("true");
      expect(add?.attrs.disabled).toBeUndefined();
      const needs = add?.attrs["aria-describedby"] ?? "";
      expect(html).toContain(`id="${needs}"`);
      expect(text).toContain("Add a listing link, even when entering facts by hand.");
      expect(text).not.toContain("Check the facts");
      for (const word of ["Import", "Loading", "Fetching"]) expect(html).not.toContain(word);
    });

    it("leaves out the names line when nobody else is in the search", async () => {
      const { searchId } = await buyerSearch();
      const html = renderToStaticMarkup(await AddHomePage({ params: Promise.resolve({ searchId }) }));
      expect(textContent(html)).not.toContain("will see it on the list");
    });
  });

  describe("fact rows", () => {
    const read = factsFromRead(
      {
        addressLine: "2210 Brantley Rd",
        city: "China Grove",
        state: "NC",
        zip: "28023",
        priceCents: 43_990_000,
        beds: 3,
        baths: 2,
        sqft: 1860,
        lotSqft: 52_272,
        propertyType: "single_family",
        status: "active",
        taxAnnualCents: 188_700,
      },
      { hvac: "forced_air" },
    );

    it("lists the spec's rows in order with formatted values and Add for missing ones", () => {
      const html = renderRows({ ...emptyFacts, ...read });
      const rows = elements(html, "button").filter((button) => button.attrs["data-fact-row"] !== undefined);
      expect(rows.map((row) => row.attrs["data-fact-row"])).toEqual([
        "price",
        "beds",
        "baths",
        "sqft",
        "lotSqft",
        "propertyType",
        "status",
        "hoa",
        "garage",
        "yearBuilt",
        "stories",
        "address",
        "more",
      ]);
      const value = (key: string) => rows.find((row) => row.attrs["data-fact-row"] === key)?.text;
      expect(value("price")).toBe("Price $439,900");
      expect(value("beds")).toBe("Beds 3");
      expect(value("baths")).toBe("Baths 2");
      expect(value("sqft")).toBe("Living area 1,860 sqft");
      expect(value("lotSqft")).toBe("Lot 1.2 acres");
      expect(value("propertyType")).toBe("Home type Single family");
      expect(value("status")).toBe("Status For sale");
      expect(value("hoa")).toBe("HOA Add");
      expect(value("garage")).toBe("Garage Add");
      expect(value("address")).toBe("Address 2210 Brantley Rd, China Grove, NC 28023");
      expect(textContent(html)).toContain("Check the facts");
    });

    it("tags facts read from the page with the site, and not the ones the person typed", () => {
      const fromRead = new Set(Object.keys(read));
      fromRead.delete("beds");
      const html = renderRows({ ...emptyFacts, ...read, beds: "4" }, { readFrom: { site: "Zillow", fields: fromRead } });
      const rows = elements(html, "button").filter((button) => button.attrs["data-fact-row"] !== undefined);
      const row = (key: string) => rows.find((item) => item.attrs["data-fact-row"] === key)?.text ?? "";
      expect(row("price")).toContain("from Zillow");
      expect(row("beds")).not.toContain("from Zillow");
      expect(row("hoa")).not.toContain("from Zillow");
    });

    it("posts every fact, including the closed More facts, as hidden fields", () => {
      const html = renderRows({ ...emptyFacts, ...read, stories: "2", summary: "Porch faces west." });
      expect(hiddenFields(html)).toMatchObject({
        price: "439,900",
        beds: "3",
        lotSqft: "52272",
        stories: "2",
        addressLine: "2210 Brantley Rd",
        zip: "28023",
        tax: "1,887",
        hvac: "forced_air",
        summary: "Porch faces west.",
        garage: "",
      });
      const more = elements(html, "button").find((button) => button.attrs["data-fact-row"] === "more");
      expect(more?.attrs["aria-expanded"]).toBe("false");
      expect(textContent(html)).not.toContain("Heat and cool");
    });

    it("shows a field's error under its row with the plain message", () => {
      const html = renderRows({ ...emptyFacts, price: "10.999" }, { error: { field: "price", message: errorMessage("validation") } });
      expect(textContent(html)).toContain("Price 10.999");
      expect(textContent(html)).toContain(errorMessage("validation"));
      expect(html).not.toContain(">validation<");
    });
  });

  describe("Edit facts page", () => {
    it("shows the pasted link read-only, the rows, Read this listing again, and Save home", async () => {
      const { userId, searchId } = await buyerSearch();
      const saved = await saveHome(userId, searchId, {
        url: brantley,
        facts: { addressLine: "2210 Brantley Rd", city: "China Grove", priceCents: 43_990_000, beds: 3 },
      });
      if (!saved.ok) throw new Error(saved.code);
      const html = renderToStaticMarkup(
        await EditHomePage({ params: Promise.resolve({ searchId, homeId: saved.homeId }) }),
      );
      const text = textContent(html);
      expect(html).not.toContain("legacy");
      expect(elements(html, "h1").map((h1) => h1.text)).toEqual(["Edit facts"]);
      const close = elements(html, "a").find((link) => link.name === "Close");
      expect(close?.attrs.href).toBe(`/s/${searchId}/homes/${saved.homeId}`);
      expect(text).toContain("Pasted link");
      expect(text).toContain("zillow.com/homedetails/2210-Brantley-Rd-China-Grove-NC-28023/54998877_zpid/");
      expect(html).not.toContain('name="url"');
      // The image field is posted only after a re-read.
      expect(html).not.toContain('name="imageUrl"');
      expect(elements(html, "button").map((button) => button.name)).toEqual(
        expect.arrayContaining(["Read this listing again", "Save home"]),
      );
      expect(text).toContain("Price $439,900");
      expect(text).toContain("Beds 3");
    });

    // The home page's unknown fit rows link here as ?focus=<field>#<field> (docs/specs/ui-overhaul.md
    // § Home detail: "An unknown row links to Edit facts with that field focused").
    it("opens the fact named by ?focus=, with More facts for one of those", async () => {
      const { userId, searchId } = await buyerSearch();
      const saved = await saveHome(userId, searchId, {
        url: brantley,
        facts: { addressLine: "2210 Brantley Rd", city: "China Grove", priceCents: 43_990_000 },
      });
      if (!saved.ok) throw new Error(saved.code);
      const render = async (focus?: string) =>
        renderToStaticMarkup(
          await EditHomePage({
            params: Promise.resolve({ searchId, homeId: saved.homeId }),
            searchParams: Promise.resolve(focus === undefined ? {} : { focus }),
          }),
        );
      const editors = (html: string) => [...html.matchAll(/data-fact-editor="([^"]+)"/g)].map((match) => match[1]);
      const moreExpanded = (html: string) => {
        const more = html.match(/<button\b[^>]*data-fact-row="more"[^>]*>/)?.[0] ?? "";
        return more.includes('aria-expanded="true"');
      };

      const lot = await render("lotSqft");
      expect(editors(lot)).toEqual(["lotSqft"]);
      expect(lot).not.toContain('data-fact-row="lotSqft"');
      expect(elements(lot, "label").map((label) => label.text)).toContain("Lot");
      expect(moreExpanded(lot)).toBe(false);

      const stalls = await render("garageStalls");
      expect(editors(stalls)).toEqual(["garageStalls"]);
      expect(moreExpanded(stalls)).toBe(true);

      // City lives in the address row.
      expect(editors(await render("city"))).toEqual(["address"]);

      for (const ignored of [undefined, "", "not-a-fact", "url"]) {
        const html = await render(ignored);
        expect(editors(html), String(ignored)).toEqual([]);
        expect(moreExpanded(html), String(ignored)).toBe(false);
      }
    });

    it("offers no re-read for a plain link", async () => {
      const { userId, searchId } = await buyerSearch();
      const saved = await saveHome(userId, searchId, { url: "https://example.com/listing/plain" });
      if (!saved.ok) throw new Error(saved.code);
      const html = renderToStaticMarkup(
        await EditHomePage({ params: Promise.resolve({ searchId, homeId: saved.homeId }) }),
      );
      expect(textContent(html)).not.toContain("Read this listing again");
    });
  });
});
