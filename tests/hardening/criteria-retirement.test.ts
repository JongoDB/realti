import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import { saveBrief } from "../../lib/brief/commands";
import { effectiveBrief, starterBrief, type BuyerBrief } from "../../lib/brief/model";
import { briefFit, scoreBrief } from "../../lib/brief/score";
import { getDb } from "../../lib/db/client";
import { criteria, memberships } from "../../lib/db/schema";
import { getHome, listHomes, saveHome, type HomeFactsInput } from "../../lib/homes/commands";
import { propertyPhrase, statusPhrase } from "../../lib/homes/phrases";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

// docs/specs/ci-hardening.md § RLT-33: stop reading, deploy, then drop. Step A keeps the table but
// nothing on the list, detail or Brief path may read it.
describe("docs/specs/ci-hardening.md › RLT-33 criteria retirement", () => {
  let buyerId: string;
  let partnerId: string;
  let searchId: string;
  let hidden = false;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const created = await createSearch(buyer.id, "Retirement search");
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values({ searchId, userId: partnerId, role: "partner" });
  });

  afterEach(async () => {
    if (hidden) await getDb().execute(sql`alter table criteria_retired_probe rename to criteria`);
    hidden = false;
  });

  async function add(slug: string, facts: HomeFactsInput) {
    const saved = await saveHome(buyerId, searchId, { url: `https://example.com/listing/${slug}`, facts });
    if (!saved.ok) throw new Error("save");
    return saved.homeId;
  }

  async function seedHomes() {
    return [
      await add("fits", { priceCents: 45_000_000, beds: 4, baths: 3, sqft: 2400, status: "active", propertyType: "single_family", city: "Lancaster", state: "PA" }),
      await add("misses", { priceCents: 80_000_000, beds: 2, baths: 1, sqft: 900, status: "pending", propertyType: "condo", city: "York", state: "PA" }),
      await add("unknown", { priceCents: 50_000_000, city: "Lititz", state: "PA" }),
    ];
  }

  // A home with criteria rows would still read the table if any reader were left.
  async function hideCriteriaTable() {
    await getDb().execute(sql`alter table criteria rename to criteria_retired_probe`);
    hidden = true;
  }

  async function expectListMatchesBrief(brief: BuyerBrief) {
    const listed = await listHomes(buyerId, searchId);
    if (!listed.ok) throw new Error(listed.code);
    for (const item of listed.homes) {
      const home = await getHome(buyerId, searchId, item.id);
      if (!home.ok) throw new Error(home.code);
      const expected = scoreBrief(brief, { ...home.home.facts, traits: home.home.traits });
      expect(item.pile).toBe(expected.pile);
      expect(item.fitLabel).toBe(expected.fitLabel);
      expect(item.bonusLabel).toBe(expected.bonusLabel);
      expect(item.briefFailLabel).toBe(expected.firstFailLabel);
      expect(item.fit).toEqual(briefFit(expected));
      expect(home.home.brief).toEqual(expected);
      expect("match" in home.home).toBe(false);
    }
    return listed.homes.map((item) => item.id);
  }

  it("scores starter and saved briefs from the stored brief with the criteria table out of reach", async () => {
    const ids = await seedHomes();
    await hideCriteriaTable();
    const starterOrder = await expectListMatchesBrief(starterBrief);
    expect(new Set(starterOrder)).toEqual(new Set(ids));

    const saved: BuyerBrief = { ...starterBrief, minBeds: 2, minSqft: null, minAcres: null, minGarageStalls: null, maxPriceCents: 85_000_000 };
    expect((await saveBrief(buyerId, searchId, saved)).ok).toBe(true);
    expect(await expectListMatchesBrief(effectiveBrief(saved))).toEqual(starterOrder);
  });

  it("renders the Brief page for buyer and partner without Older rules or a criteria read", async () => {
    await seedHomes();
    await hideCriteriaTable();
    for (const viewer of ["buyer@example.com", "partner@example.com"]) {
      await signIn(viewer, mailer);
      const html = renderToStaticMarkup(await CriteriaPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({ error: "criterion_cap", field: "criterion" }) }));
      expect(textContent(html)).not.toContain("Older rules");
    }
  });

  it("keeps the shared property and status phrases", () => {
    expect([propertyPhrase("single_family"), propertyPhrase("multi_family"), propertyPhrase("unlisted")]).toEqual(["Single family", "Multi-family", "unlisted"]);
    expect([statusPhrase("active"), statusPhrase("off_market"), statusPhrase("unsure"), statusPhrase("x")]).toEqual(["For sale", "Off market", "Not sure", "x"]);
  });

  it("keeps the legacy wire fields constant for native clients", async () => {
    await seedHomes();
    // A leftover row must not change anything the list reports.
    await getDb().insert(criteria).values({ searchId, polarity: "must_have", field: "beds", operator: "gte", value: { value: 9 }, position: 0, createdByUserId: buyerId });
    const listed = await listHomes(buyerId, searchId);
    if (!listed.ok) throw new Error(listed.code);
    for (const item of listed.homes) {
      expect(item).not.toHaveProperty("matchOverall");
      expect(item).not.toHaveProperty("firstFailLabel");
    }
    const { readHomesList } = await import("../../lib/api/v1/homes-list");
    const wire = await readHomesList(buyerId, searchId, {});
    if (!wire.ok) throw new Error(wire.code);
    expect(wire.homes).toHaveLength(3);
    for (const item of wire.homes) {
      expect(item.matchOverall).toBe("unevaluated");
      expect(item.firstFailLabel).toBeNull();
    }
  });
});
