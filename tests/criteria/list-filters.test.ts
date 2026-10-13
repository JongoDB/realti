import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { createCriterionAction } from "../../app/s/[searchId]/criteria/actions";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import SearchPage from "../../app/s/[searchId]/page";
import { clearVoteLabel, criteriaEmpty } from "../../lib/copy";
import { createCriterion } from "../../lib/criteria/commands";
import { errorMessage } from "../../lib/errors";
import { getDb } from "../../lib/db/client";
import { homes, memberships } from "../../lib/db/schema";
import { listHomes, saveHome, type HomeFactsInput } from "../../lib/homes/commands";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { buttonNames, textContent } from "../helpers/html";
import { redirectPath } from "../helpers/redirect";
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

  async function ids(filters?: {
    match?: string;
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

    expect(await listHomes(buyerId, searchId, { match: "nope" })).toEqual({ ok: false, code: "validation" });
    expect(await listHomes(buyerId, searchId, { status: "leased" })).toEqual({ ok: false, code: "validation" });
    expect(await listHomes(buyerId, searchId, { myVote: "loved" })).toEqual({ ok: false, code: "validation" });

    const before = await listHomes(buyerId, searchId, { match: "unevaluated" });
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    expect(before.homes.map((home) => home.id)).toEqual([failPrice, unsure, hasPrice, nullPrice]);
    expect(before.homes.every((home) => home.matchOverall === "unevaluated")).toBe(true);
    expect(before.homes.every((home) => home.firstFailLabel === null)).toBe(true);

    const created = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "price",
      operator: "lte",
      value: { value: 90000000 },
    });
    expect(created.ok).toBe(true);
    const beds = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "beds",
      operator: "gte",
      value: { value: 5 },
    });
    expect(beds.ok).toBe(true);

    const scored = await listHomes(buyerId, searchId);
    expect(scored.ok).toBe(true);
    if (!scored.ok) return;
    const byId = new Map(scored.homes.map((home) => [home.id, home]));
    expect(byId.get(hasPrice)?.matchOverall).toBe("fail");
    expect(byId.get(hasPrice)?.firstFailLabel).toBe("Must have: beds ≥ 5");
    expect(byId.get(nullPrice)?.matchOverall).toBe("unknown");
    expect(byId.get(nullPrice)?.firstFailLabel).toBeNull();
    expect(byId.get(unsure)?.matchOverall).toBe("fail");
    expect(byId.get(unsure)?.firstFailLabel).toBe("Must have: beds ≥ 5");
    expect(byId.get(failPrice)?.matchOverall).toBe("fail");
    expect(byId.get(failPrice)?.firstFailLabel).toBe("Must have: price ≤ $900,000");

    expect(await ids({ match: "fail" })).toEqual([failPrice, unsure, hasPrice]);
    expect(await ids({ match: "pass" })).toEqual([]);
    expect(await ids({ match: "unknown" })).toEqual([nullPrice]);
    expect(await ids({ match: "unevaluated" })).toEqual([]);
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

    const unevaluated = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(unevaluated).not.toContain("No criteria set");
    expect(unevaluated).toContain("215 Valley St");
    expect(unevaluated).toContain("$900,000");
    expect(unevaluated).toContain("Beds 3");
    expect(unevaluated).toContain("Baths 2");
    expect(unevaluated).toContain("Sqft 1400");
    expect(unevaluated).not.toContain("Status active");
    expect(unevaluated).toContain("Yes 0 · Maybe 0 · No 0");
    expect(unevaluated).toContain("You haven't voted");
    expect(unevaluated).not.toContain("You:");
    expect(unevaluated).not.toContain(clearVoteLabel);
    expect(unevaluated).not.toContain("aria-pressed");
    expect(unevaluated).not.toContain("Meets criteria");
    expect(unevaluated).not.toContain("overflow-x-auto");
    expect(unevaluated).toContain("overflow-x-hidden");
    expect(unevaluated).toContain("max-w-[40rem]");

    expect(
      await createCriterion(buyerId, searchId, {
        polarity: "must_have",
        field: "beds",
        operator: "gte",
        value: { value: 3 },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await createCriterion(buyerId, searchId, {
        polarity: "must_have",
        field: "baths",
        operator: "gte",
        value: { value: 2 },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await createCriterion(buyerId, searchId, {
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
    expect(three).toContain("215 Valley St");
    expect(three).toContain("$900,000");
    expect(three).toContain("Beds 3");
    expect(three).toContain("Baths 2");
    expect(three).toContain("Sqft 1400");
    expect(three).not.toContain("Status active");
    expect(three).toContain("Failtown");
    expect(three).toContain("Blankville");
    expect(three).toContain("Yes 0 · Maybe 0 · No 0");
    expect(three).toContain("You haven't voted");
    expect(three).not.toContain("3 haven't voted");
    expect(three).toContain(`/s/${searchId}/homes/${passing}`);
    expect(three).toContain(`/s/${searchId}/homes/${failing}`);
    expect(three).toContain(`/s/${searchId}/homes/${missing}`);

    expect(
      await createCriterion(buyerId, searchId, {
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
    expect(priced).toContain("Oakland");
    expect(priced).toContain("Failtown");
    expect(priced).not.toContain("Blankville");

    const beds = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ minBeds: "3" }),
      }),
    );
    expect(beds).toContain("Oakland");
    expect(beds).not.toContain("Blankville");
    expect(beds).not.toContain("Failtown");

    const invalid = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ match: "nope" }),
      }),
    );
    expect(invalid).toContain("validation");

    const buyerDetail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: missing }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buyerDetail).toContain("Must have: beds ≥ 3");
    expect(buyerDetail).toContain("unknown");
    expect(buyerDetail).toContain("Enter this to score the home");
    expect(buyerDetail).toContain(`/s/${searchId}/homes/${missing}/edit`);

    await signIn("realtor@example.com", mailer);
    const realtorDetail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId: missing }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(realtorDetail).toContain("Must have: beds ≥ 3");
    expect(realtorDetail).toContain("unknown");
    expect(realtorDetail).not.toContain("Enter this to score the home");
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
    expect(votedList).toContain("You: Yes");
    expect(votedList).toContain("Yes 1 · Maybe 0 · No 0");
    expect(votedList).toContain("Yes 0 · Maybe 0 · No 0");
    expect(votedList).not.toContain("2 haven't voted");
    expect(votedList.match(/You: /g)?.length).toBe(1);
    expect(votedList).not.toContain("You: Maybe");
    expect(votedList).not.toContain("You: No");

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
    expect(maybeList).toContain("<p>Maybe</p>");
    expect(maybeList).not.toContain("You: Maybe");
    expect(maybeList).not.toContain("You: Yes");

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
    expect(noList).toContain("<p>No</p>");
    expect(noList).not.toContain("You: No");
    expect(noList).not.toContain("You: Yes");
    expect(votedList).not.toContain(clearVoteLabel);
    expect(votedList).not.toContain("aria-pressed");
    expect(votedList).toContain("$900,000");
    expect(votedList).toContain("Beds 3");
    expect(votedList).toContain("Baths 2");
    expect(votedList).toContain("Sqft 1400");
    expect(votedList).not.toContain("Status active");
  });

  it("counts pass, fail, and unknown on the criteria page", async () => {
    await signIn("buyer@example.com", mailer);
    const empty = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    // With no legacy rows the brief page shows no Older rules card (docs/specs/ui-overhaul.md § Brief).
    expect(criteriaEmpty).toBe("No must-haves or must-nots yet.");
    expect(textContent(empty)).not.toContain("Older rules");
    expect(empty).not.toMatch(/\d pass/);
    expect(empty).not.toMatch(/\d fail/);
    expect(empty).not.toMatch(/\d unknown/);
    expect(empty).not.toContain("unevaluated");
    expect(buttonNames(empty)).toContain("Save brief");
    expect(empty).toContain("max-w-[1280px]");

    const cap = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({ error: "criterion_cap", field: "criterion" }),
      }),
    );
    // The code is read but never shown; its sentence is (docs/specs/ui-overhaul.md § Forms).
    expect(textContent(cap)).toContain(errorMessage("criterion_cap"));
    expect(textContent(cap)).not.toContain("criterion_cap");

    await add("pass", { priceCents: 90000000 });
    await add("fail", { priceCents: 90000001 });
    await add("unknown", { priceCents: null });
    const created = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "price",
      operator: "lte",
      value: { value: 90000000 },
    });
    expect(created.ok).toBe(true);

    const html = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(textContent(html)).toContain("Older rules");
    expect(textContent(html)).toContain("Must have: price ≤ $900,000");
    expect(textContent(html)).toContain("1 pass, 1 fail, 1 unknown");
    expect(html).not.toContain("unevaluated");
    expect(html).not.toContain(criteriaEmpty);
    expect(buttonNames(html)).toContain("Delete Must have: price ≤ $900,000");

    const invalid = new FormData();
    invalid.set("searchId", searchId);
    invalid.set("polarity", "must_have");
    invalid.set("field", "beds");
    invalid.set("operator", "between");
    invalid.set("min", "1");
    invalid.set("max", "3");
    expect(await redirectPath(() => createCriterionAction(invalid))).toBe(
      `/s/${searchId}/criteria?error=validation&field=criterion`,
    );

    const price = new FormData();
    price.set("searchId", searchId);
    price.set("polarity", "must_have");
    price.set("field", "hoa_monthly");
    price.set("operator", "eq");
    price.set("value", "0");
    expect(await redirectPath(() => createCriterionAction(price))).toBe(`/s/${searchId}/criteria`);

    const beds = new FormData();
    beds.set("searchId", searchId);
    beds.set("polarity", "must_not");
    beds.set("field", "beds");
    beds.set("operator", "gte");
    beds.set("value", "3");
    expect(await redirectPath(() => createCriterionAction(beds))).toBe(`/s/${searchId}/criteria`);

    const { listCriteria } = await import("../../lib/criteria/commands");
    const listed = await listCriteria(buyerId, searchId);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.criteria.find((item) => item.field === "hoa_monthly")?.value).toEqual({ value: 0 });
    expect(listed.criteria.find((item) => item.field === "beds")?.value).toEqual({ value: 3 });

    await signIn("partner@example.com", mailer);
    const partnerHtml = renderToStaticMarkup(
      await CriteriaPage({
        params: Promise.resolve({ searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(textContent(partnerHtml)).toContain("Must have: price ≤ $900,000");
    expect(textContent(partnerHtml)).toContain("1 pass, 1 fail, 1 unknown");
    expect(buttonNames(partnerHtml)).not.toContain("Save brief");
    expect(buttonNames(partnerHtml).filter((name) => name.startsWith("Delete"))).toEqual([]);
    expect(partnerHtml).not.toContain("unevaluated");
  });
});
