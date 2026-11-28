import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import SearchPage from "../../app/s/[searchId]/page";
import { clearVoteLabel } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { criteria, homes, memberships } from "../../lib/db/schema";
import { getHome, listHomes, saveHome, type HomeFactsInput } from "../../lib/homes/commands";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { elements, links, textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

describe("docs/specs/shared-search.md", () => {
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let searchId: string;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    const reset = await resetApp();
    mailer = reset.mailer;
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    realtorId = realtor.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
    ]);
  });

  async function add(slug: string, facts: HomeFactsInput) {
    const saved = await saveHome(buyerId, searchId, {
      url: `https://example.com/listing/${slug}`,
      facts,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error("save");
    return saved.homeId;
  }

  // RLT-33 Step A keeps the table but removes every writer: insert leftover rows directly.
  let legacyPosition = 0;
  async function legacyRule(rule: { polarity: string; field: string; operator: string; value: { value: number } }) {
    await getDb().insert(criteria).values({ searchId, ...rule, position: legacyPosition++, createdByUserId: buyerId });
    return { ok: true as const };
  }

  async function ids(filters?: {
    myVote?: string;
    status?: string;
    minBeds?: number;
    maxPriceCents?: number;
  }) {
    const listed = await listHomes(buyerId, searchId, filters);
    expect(listed.ok).toBe(true);
    if (!listed.ok) throw new Error("list");
    return listed.homes.map((home) => home.id);
  }

  it("filters homes after scoring and sorts newest first", async () => {
    const nullPrice = await add("null-price", { city: "NullPrice", beds: null, status: null, priceCents: null });
    const hasPrice = await add("has-price", {
      city: "HasPrice",
      priceCents: 90000000,
      beds: 3,
      status: "active",
    });
    const unsure = await add("unsure", { city: "UnsureHome", priceCents: 1, beds: 1, status: "unsure" });
    const failPrice = await add("fail-price", {
      city: "FailPrice",
      priceCents: 90000001,
      beds: 4,
      status: "pending",
    });
    await getDb().update(homes).set({ createdAt: new Date("2020-01-01T00:00:00Z") }).where(eq(homes.id, nullPrice));
    await getDb().update(homes).set({ createdAt: new Date("2021-01-01T00:00:00Z") }).where(eq(homes.id, hasPrice));
    await getDb().update(homes).set({ createdAt: new Date("2022-01-01T00:00:00Z") }).where(eq(homes.id, unsure));
    await getDb().update(homes).set({ createdAt: new Date("2023-01-01T00:00:00Z") }).where(eq(homes.id, failPrice));

    expect(await ids()).toEqual([failPrice, unsure, hasPrice, nullPrice]);
    expect(await ids({})).toEqual([failPrice, unsure, hasPrice, nullPrice]);

    const maxPrice = await ids({ maxPriceCents: 90000000 });
    expect(maxPrice).not.toContain(nullPrice);
    expect(maxPrice).toContain(hasPrice);
    expect(maxPrice).not.toContain(failPrice);

    const minBeds = await ids({ minBeds: 3 });
    expect(minBeds).not.toContain(nullPrice);
    expect(minBeds).toContain(hasPrice);

    await getDb().execute(sql`
      insert into votes (home_id, user_id, vote, voter_role)
      values (${hasPrice}::uuid, ${buyerId}, 'yes', 'buyer')
    `);
    const unvoted = await ids({ myVote: "unvoted" });
    expect(unvoted).toContain(nullPrice);
    expect(unvoted).not.toContain(hasPrice);
    const yes = await ids({ myVote: "yes" });
    expect(yes).toContain(hasPrice);
    expect(yes).not.toContain(nullPrice);
    const listedVote = await listHomes(buyerId, searchId);
    expect(listedVote.ok).toBe(true);
    if (!listedVote.ok) throw new Error("list");
    expect(listedVote.homes.find((home) => home.id === hasPrice)?.myVote).toBe("yes");
    expect(listedVote.homes.find((home) => home.id === nullPrice)?.myVote).toBeNull();
    expect(listedVote.homes.find((home) => home.id === hasPrice)?.tally).toEqual({
      yes: 1,
      maybe: 0,
      no: 0,
      unvoted: 2,
    });
    expect(await ids({ myVote: "yes", maxPriceCents: 90000000 })).toEqual([hasPrice]);

    const notEntered = await ids({ status: "not_entered" });
    expect(notEntered).toContain(nullPrice);
    expect(notEntered).not.toContain(hasPrice);
    const unsureOnly = await ids({ status: "unsure" });
    expect(unsureOnly).toEqual([unsure]);
    expect(unsureOnly).not.toContain(nullPrice);
    const active = await ids({ status: "active" });
    expect(active).not.toContain(nullPrice);
    expect(active).toContain(hasPrice);

    const both = await ids({ maxPriceCents: 90000000, minBeds: 3 });
    expect(both).toEqual([hasPrice]);

    expect(await listHomes(buyerId, searchId, { status: "leased" })).toEqual({ ok: false, code: "validation" });
    expect(await listHomes(buyerId, searchId, { myVote: "loved" })).toEqual({ ok: false, code: "validation" });

    // RLT-33: a leftover legacy row changes neither the order nor what the list reports.
    await legacyRule({ polarity: "must_have", field: "beds", operator: "gte", value: { value: 5 } });
    expect(await ids()).toEqual([failPrice, unsure, hasPrice, nullPrice]);
  });

  it("shows match text, criteria summary, and filter chips on the list", async () => {
    await signIn("buyer@example.com", mailer);
    const passing = await add("pass", {
      addressLine: "215 Valley St",
      city: "Oakland",
      priceCents: 90000000,
      beds: 3,
      baths: 2,
      sqft: 1400,
      status: "active",
    });
    const failing = await add("fail", {
      city: "Failtown",
      priceCents: 100,
      beds: 1,
      baths: 1,
      sqft: 800,
      status: "active",
    });
    const missing = await add("missing", { city: "Blankville", beds: null, priceCents: null });

    // The list shows each home's price and stats and never the legacy criteria (docs/specs/ui-overhaul.md).
    const listText = (html: string) => textContent(html);
    const cardFor = (html: string, homeId: string) =>
      elements(html, "article").find((card) => card.html.includes(`/s/${searchId}/homes/${homeId}"`));
    const unevaluated = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(unevaluated).not.toContain("No criteria set");
    expect(unevaluated).not.toContain("Match");
    expect(listText(unevaluated)).toContain("215 Valley St");
    expect(listText(unevaluated)).toContain("$900,000");
    expect(listText(unevaluated)).toContain("3 bd 2 ba 1,400 sqft");
    expect(unevaluated).not.toContain("Status active");
    expect(listText(cardFor(unevaluated, passing)?.html ?? "")).toContain("No votes yet");
    expect(listText(cardFor(unevaluated, passing)?.html ?? "")).toContain("Your turn to vote");
    expect(unevaluated).not.toContain(clearVoteLabel);
    expect(unevaluated).not.toContain("Meets criteria");
    expect(
      await legacyRule({
        polarity: "must_have",
        field: "beds",
        operator: "gte",
        value: { value: 3 },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await legacyRule({
        polarity: "must_have",
        field: "baths",
        operator: "gte",
        value: { value: 2 },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await legacyRule({
        polarity: "must_have",
        field: "sqft",
        operator: "gte",
        value: { value: 1200 },
      }),
    ).toMatchObject({ ok: true });

    const three = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(three).not.toContain("Must have: beds ≥ 3");
    expect(three).not.toContain("Must have: baths ≥ 2");
    expect(three).not.toContain("Must have: sqft ≥ 1,200");
    expect(three).not.toMatch(/and \d+ more/);
    expect(three).not.toContain("Meets criteria");
    expect(three).not.toContain("Missing facts");
    expect(listText(three)).toContain("215 Valley St");
    expect(listText(three)).toContain("$900,000");
    expect(listText(three)).toContain("3 bd 2 ba 1,400 sqft");
    expect(three).not.toContain("Status active");
    expect(listText(three)).toContain("Failtown");
    expect(listText(three)).toContain("Blankville");
    expect(three).toContain(`/s/${searchId}/homes/${passing}`);
    expect(three).toContain(`/s/${searchId}/homes/${failing}`);
    expect(three).toContain(`/s/${searchId}/homes/${missing}`);

    expect(
      await legacyRule({
        polarity: "must_have",
        field: "year_built",
        operator: "gte",
        value: { value: 1990 },
      }),
    ).toMatchObject({ ok: true });
    const four = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(four).not.toContain("Must have: beds ≥ 3");
    expect(four).not.toContain("Must have: baths ≥ 2");
    expect(four).not.toContain("Must have: sqft ≥ 1,200");
    expect(four).not.toContain("and 1 more");
    expect(four).not.toContain("Must have: year built ≥ 1990");

    const priced = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ maxPriceCents: "90000000" }),
      }),
    );
    expect(listText(priced)).toContain("Oakland");
    expect(listText(priced)).toContain("Failtown");
    expect(listText(priced)).not.toContain("Blankville");

    const beds = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ minBeds: "3" }),
      }),
    );
    expect(listText(beds)).toContain("Oakland");
    expect(listText(beds)).not.toContain("Blankville");
    expect(listText(beds)).not.toContain("Failtown");

    // A value the list can't use is dropped: every home shows, and no code is printed.
    const invalid = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ match: "nope" }),
      }),
    );
    expect(invalid).not.toContain("validation");
    expect(elements(invalid, "article")).toHaveLength(3);

    const buyerDetail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: missing }),
        searchParams: Promise.resolve({}),
      }),
    );
    // The home page shows the brief's rules, not the legacy criteria (docs/specs/ui-overhaul.md
    // § Beyond the UI). An unknown rule links the household to Edit facts with that field.
    expect(buyerDetail).not.toContain("Must have: beds ≥ 3");
    expect(textContent(buyerDetail)).toContain(`Not known yet: 3 or more beds ${detailCopy.addFact}`);
    expect(links(buyerDetail)).toContainEqual({
      name: detailCopy.addFactLabel("3 or more beds"),
      href: `/s/${searchId}/homes/${missing}/edit?focus=beds#beds`,
    });

    await signIn("realtor@example.com", mailer);
    const realtorDetail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: missing }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(realtorDetail).not.toContain("Must have: beds ≥ 3");
    expect(textContent(realtorDetail)).toContain(`Not known yet: 3 or more beds ${detailCopy.unknownFact}`);
    expect(links(realtorDetail).map((link) => link.name)).not.toContain(detailCopy.addFactLabel("3 or more beds"));
    expect(realtorDetail).not.toContain(`/homes/${missing}/edit`);

    await signIn("buyer@example.com", mailer);
    await getDb().execute(sql`
      insert into votes (home_id, user_id, vote, voter_role)
      values (${passing}::uuid, ${buyerId}, 'yes', 'buyer')
    `);
    const votedList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // The voted card shows the tally instead of the vote buttons; the others still ask.
    const voted = cardFor(votedList, passing);
    expect(listText(voted?.html ?? "")).toContain("1 yes");
    expect(voted?.html).not.toContain("aria-pressed");
    expect(listText(voted?.html ?? "")).not.toContain("Your turn");
    expect(listText(cardFor(votedList, failing)?.html ?? "")).toContain("No votes yet");
    expect(votedList).not.toContain(clearVoteLabel);

    await getDb().execute(sql`
      update votes set vote = 'maybe'
      where home_id = ${passing}::uuid and user_id = ${buyerId}
    `);
    const maybeList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(listText(cardFor(maybeList, passing)?.html ?? "")).toContain("1 maybe");
    expect(listText(cardFor(maybeList, passing)?.html ?? "")).not.toContain("1 yes");

    await getDb().execute(sql`
      update votes set vote = 'no'
      where home_id = ${passing}::uuid and user_id = ${buyerId}
    `);
    const noList = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(listText(cardFor(noList, passing)?.html ?? "")).toContain("1 no");
    expect(listText(cardFor(noList, passing)?.html ?? "")).not.toContain("1 maybe");
    expect(listText(votedList)).toContain("$900,000");
    expect(listText(votedList)).toContain("3 bd 2 ba 1,400 sqft");
    expect(votedList).not.toContain("Status active");
  });

  it("maps stored money to numbers", async () => {
    const saved = await saveHome(buyerId, searchId, {
      url: "https://example.com/listing/money",
      facts: { priceCents: 90000000, hoaMonthlyCents: 10000000000 },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const loaded = await getHome(buyerId, searchId, saved.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.facts.priceCents).toBe(90000000);
    expect(typeof loaded.home.facts.priceCents).toBe("number");
    expect(loaded.home.facts.hoaMonthlyCents).toBe(10000000000);
    expect(typeof loaded.home.facts.hoaMonthlyCents).toBe("number");
  });
});
