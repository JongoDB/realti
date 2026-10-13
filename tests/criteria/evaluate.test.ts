import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { criteriaEmpty } from "../../lib/copy";
import { createCriterion, deleteCriterion, listCriteria } from "../../lib/criteria/commands";
import { evaluateCriterion, evaluateHome } from "../../lib/criteria/evaluate";
import type { Criterion, CriterionValue, HomeFacts } from "../../lib/criteria/fields";
import { formatCriterion } from "../../lib/criteria/format";
import { getDb } from "../../lib/db/client";
import { criteria } from "../../lib/db/schema";
import { getHome, saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

function rule(input: {
  polarity: Criterion["polarity"];
  field: Criterion["field"];
  operator: Criterion["operator"];
  value: CriterionValue;
  position?: number;
}): Criterion {
  return {
    id: crypto.randomUUID(),
    searchId: "00000000-0000-4000-8000-000000000099",
    position: input.position ?? 0,
    polarity: input.polarity,
    field: input.field,
    operator: input.operator,
    value: input.value,
  };
}

const priceLte = {
  polarity: "must_have" as const,
  field: "price" as const,
  operator: "lte" as const,
  value: { value: 90000000 },
};

describe("docs/specs/shared-search.md", () => {
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let strangerId: string;
  let searchId: string;

  beforeEach(async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const stranger = await insertUser("stranger@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    realtorId = realtor.id;
    strangerId = stranger.id;
    searchId = created.searchId;
    const { memberships } = await import("../../lib/db/schema");
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
    ]);
  });

  it("evaluates vectors 1–29", () => {
    const rows: Array<{
      polarity: Criterion["polarity"];
      field: Criterion["field"];
      operator: Criterion["operator"];
      value: CriterionValue;
      home: HomeFacts;
      expected: "pass" | "fail" | "unknown";
    }> = [
      { ...priceLte, home: { priceCents: 90000000 }, expected: "pass" },
      { ...priceLte, home: { priceCents: 90000001 }, expected: "fail" },
      { ...priceLte, home: { priceCents: null }, expected: "unknown" },
      {
        polarity: "must_have",
        field: "price",
        operator: "between",
        value: { min: 80000000, max: 90000000 },
        home: { priceCents: 80000000 },
        expected: "pass",
      },
      {
        polarity: "must_have",
        field: "price",
        operator: "between",
        value: { min: 80000000, max: 90000000 },
        home: { priceCents: 79999999 },
        expected: "fail",
      },
      {
        polarity: "must_not",
        field: "property_type",
        operator: "eq",
        value: { value: "manufactured" },
        home: { propertyType: "single_family" },
        expected: "pass",
      },
      {
        polarity: "must_not",
        field: "property_type",
        operator: "eq",
        value: { value: "manufactured" },
        home: { propertyType: "manufactured" },
        expected: "fail",
      },
      {
        polarity: "must_not",
        field: "property_type",
        operator: "eq",
        value: { value: "manufactured" },
        home: { propertyType: null },
        expected: "unknown",
      },
      {
        polarity: "must_have",
        field: "property_type",
        operator: "not_in",
        value: { values: ["manufactured", "land"] },
        home: { propertyType: "condo" },
        expected: "pass",
      },
      {
        polarity: "must_have",
        field: "property_type",
        operator: "not_in",
        value: { values: ["manufactured", "land"] },
        home: { propertyType: "land" },
        expected: "fail",
      },
      {
        polarity: "must_have",
        field: "beds",
        operator: "gte",
        value: { value: 3 },
        home: { beds: 3 },
        expected: "pass",
      },
      {
        polarity: "must_have",
        field: "beds",
        operator: "gte",
        value: { value: 3 },
        home: { beds: 2 },
        expected: "fail",
      },
      {
        polarity: "must_have",
        field: "baths",
        operator: "gte",
        value: { value: 2 },
        home: { baths: 2.5 },
        expected: "pass",
      },
      {
        polarity: "must_not",
        field: "hoa_monthly",
        operator: "gte",
        value: { value: 40000 },
        home: { hoaMonthlyCents: 0 },
        expected: "pass",
      },
      {
        polarity: "must_not",
        field: "hoa_monthly",
        operator: "gte",
        value: { value: 40000 },
        home: { hoaMonthlyCents: 40000 },
        expected: "fail",
      },
      {
        polarity: "must_not",
        field: "hoa_monthly",
        operator: "gte",
        value: { value: 40000 },
        home: { hoaMonthlyCents: null },
        expected: "unknown",
      },
      {
        polarity: "must_have",
        field: "status",
        operator: "in",
        value: { values: ["active"] },
        home: { status: null },
        expected: "unknown",
      },
      {
        polarity: "must_have",
        field: "status",
        operator: "in",
        value: { values: ["active"] },
        home: { status: "unsure" },
        expected: "unknown",
      },
      {
        polarity: "must_have",
        field: "status",
        operator: "in",
        value: { values: ["active"] },
        home: { status: "pending" },
        expected: "fail",
      },
      {
        polarity: "must_have",
        field: "status",
        operator: "in",
        value: { values: ["active"] },
        home: { status: "active" },
        expected: "pass",
      },
      {
        polarity: "must_have",
        field: "city",
        operator: "eq",
        value: { value: "Oakland" },
        home: { city: " oakland " },
        expected: "pass",
      },
      {
        polarity: "must_have",
        field: "city",
        operator: "eq",
        value: { value: "Oakland" },
        home: { city: "Berkeley" },
        expected: "fail",
      },
      {
        polarity: "must_have",
        field: "garage",
        operator: "eq",
        value: { value: true },
        home: { garage: false },
        expected: "fail",
      },
      {
        polarity: "must_have",
        field: "garage",
        operator: "eq",
        value: { value: true },
        home: { garage: null },
        expected: "unknown",
      },
      {
        polarity: "must_have",
        field: "garage",
        operator: "eq",
        value: { value: true },
        home: { garage: true },
        expected: "pass",
      },
    ];

    expect(rows).toHaveLength(25);
    rows.forEach((row, index) => {
      expect(evaluateCriterion(rule(row), row.home), `vector ${index + 1}`).toBe(row.expected);
    });

    expect(evaluateHome([], { priceCents: 1 })).toBe("unevaluated");
    expect(
      evaluateHome(
        [
          rule({ polarity: "must_have", field: "beds", operator: "gte", value: { value: 3 }, position: 0 }),
          rule({ polarity: "must_have", field: "price", operator: "lte", value: { value: 90000000 }, position: 1 }),
        ],
        { beds: 3, priceCents: null },
      ),
    ).toBe("unknown");
    expect(
      evaluateHome(
        [
          rule({ polarity: "must_have", field: "city", operator: "eq", value: { value: "Oakland" }, position: 0 }),
          rule({ polarity: "must_have", field: "beds", operator: "gte", value: { value: 3 }, position: 1 }),
          rule({ polarity: "must_have", field: "price", operator: "lte", value: { value: 1 }, position: 2 }),
        ],
        { city: "Oakland", beds: 2, priceCents: null },
      ),
    ).toBe("fail");
    expect(
      evaluateHome(
        [
          rule({ polarity: "must_have", field: "city", operator: "eq", value: { value: "Oakland" }, position: 1 }),
          rule({ polarity: "must_have", field: "beds", operator: "gte", value: { value: 3 }, position: 0 }),
          rule({ polarity: "must_have", field: "price", operator: "lte", value: { value: 90000000 }, position: 2 }),
        ],
        { city: "Oakland", beds: 3, priceCents: 90000000 },
      ),
    ).toBe("pass");

    expect(
      evaluateCriterion(rule(priceLte), { priceCents: "90000000" as unknown as number }),
    ).toBe("unknown");
  });

  it("formats both criterion label tables", () => {
    const first: Array<[Parameters<typeof rule>[0], string]> = [
      [priceLte, "Must have: price ≤ $900,000"],
      [
        {
          polarity: "must_have",
          field: "price",
          operator: "between",
          value: { min: 80000000, max: 90000000 },
        },
        "Must have: price is $800,000–$900,000",
      ],
      [
        { polarity: "must_not", field: "hoa_monthly", operator: "gte", value: { value: 40000 } },
        "Must not: HOA ≥ $400/mo",
      ],
      [
        { polarity: "must_have", field: "tax_annual", operator: "lte", value: { value: 1200000 } },
        "Must have: taxes ≤ $12,000/yr",
      ],
      [{ polarity: "must_have", field: "beds", operator: "gte", value: { value: 3 } }, "Must have: beds ≥ 3"],
      [
        { polarity: "must_have", field: "baths", operator: "gte", value: { value: 2.5 } },
        "Must have: baths ≥ 2.5",
      ],
      [
        { polarity: "must_have", field: "sqft", operator: "gte", value: { value: 1200 } },
        "Must have: sqft ≥ 1,200",
      ],
      [
        { polarity: "must_have", field: "lot_sqft", operator: "gte", value: { value: 5000 } },
        "Must have: lot ≥ 5,000 sqft",
      ],
      [
        { polarity: "must_have", field: "year_built", operator: "gte", value: { value: 1990 } },
        "Must have: year built ≥ 1990",
      ],
      [
        { polarity: "must_have", field: "days_on_market", operator: "lte", value: { value: 14 } },
        "Must have: days on market ≤ 14",
      ],
      [
        { polarity: "must_not", field: "property_type", operator: "eq", value: { value: "manufactured" } },
        "Must not: property type is Manufactured",
      ],
      [
        {
          polarity: "must_have",
          field: "property_type",
          operator: "not_in",
          value: { values: ["manufactured", "land"] },
        },
        "Must have: property type is not Manufactured or Land",
      ],
      [
        { polarity: "must_have", field: "city", operator: "eq", value: { value: "Oakland" } },
        "Must have: city is Oakland",
      ],
      [
        {
          polarity: "must_have",
          field: "city",
          operator: "in",
          value: { values: ["Oakland", "Berkeley"] },
        },
        "Must have: city is Oakland or Berkeley",
      ],
      [{ polarity: "must_have", field: "state", operator: "eq", value: { value: "CA" } }, "Must have: state is CA"],
      [{ polarity: "must_have", field: "zip", operator: "eq", value: { value: "94611" } }, "Must have: ZIP is 94611"],
      [
        {
          polarity: "must_have",
          field: "status",
          operator: "in",
          value: { values: ["active", "pending"] },
        },
        "Must have: status is For sale or Pending",
      ],
      [
        { polarity: "must_have", field: "parking_spaces", operator: "gte", value: { value: 2 } },
        "Must have: parking spaces ≥ 2",
      ],
      [
        { polarity: "must_have", field: "garage", operator: "eq", value: { value: true } },
        "Must have: a garage",
      ],
      [
        { polarity: "must_have", field: "garage", operator: "eq", value: { value: false } },
        "Must have: no garage",
      ],
      [
        { polarity: "must_not", field: "garage", operator: "eq", value: { value: true } },
        "Must not: a garage",
      ],
      [
        { polarity: "must_not", field: "garage", operator: "eq", value: { value: false } },
        "Must not: no garage",
      ],
    ];

    const second: Array<[Parameters<typeof rule>[0], string]> = [
      [
        { polarity: "must_have", field: "price", operator: "gte", value: { value: 90000000 } },
        "Must have: price ≥ $900,000",
      ],
      [{ polarity: "must_have", field: "beds", operator: "eq", value: { value: 3 } }, "Must have: beds = 3"],
      [{ polarity: "must_have", field: "beds", operator: "lte", value: { value: 4 } }, "Must have: beds ≤ 4"],
      [{ polarity: "must_have", field: "baths", operator: "eq", value: { value: 2 } }, "Must have: baths = 2"],
      [{ polarity: "must_have", field: "baths", operator: "lte", value: { value: 3 } }, "Must have: baths ≤ 3"],
      [
        { polarity: "must_have", field: "sqft", operator: "lte", value: { value: 2000 } },
        "Must have: sqft ≤ 2,000",
      ],
      [
        { polarity: "must_have", field: "sqft", operator: "between", value: { min: 1000, max: 2000 } },
        "Must have: sqft is 1,000–2,000",
      ],
      [
        { polarity: "must_have", field: "lot_sqft", operator: "lte", value: { value: 5000 } },
        "Must have: lot ≤ 5,000 sqft",
      ],
      [
        { polarity: "must_have", field: "lot_sqft", operator: "between", value: { min: 1000, max: 5000 } },
        "Must have: lot is 1,000–5,000 sqft",
      ],
      [
        { polarity: "must_have", field: "hoa_monthly", operator: "eq", value: { value: 0 } },
        "Must have: HOA = $0/mo",
      ],
      [
        { polarity: "must_have", field: "hoa_monthly", operator: "gte", value: { value: 40000 } },
        "Must have: HOA ≥ $400/mo",
      ],
      [
        { polarity: "must_have", field: "hoa_monthly", operator: "lte", value: { value: 40000 } },
        "Must have: HOA ≤ $400/mo",
      ],
      [
        { polarity: "must_have", field: "tax_annual", operator: "gte", value: { value: 1200000 } },
        "Must have: taxes ≥ $12,000/yr",
      ],
      [
        {
          polarity: "must_have",
          field: "tax_annual",
          operator: "between",
          value: { min: 100000, max: 1200000 },
        },
        "Must have: taxes is $1,000–$12,000/yr",
      ],
      [
        { polarity: "must_have", field: "year_built", operator: "lte", value: { value: 1990 } },
        "Must have: year built ≤ 1990",
      ],
      [
        { polarity: "must_have", field: "year_built", operator: "between", value: { min: 1900, max: 1990 } },
        "Must have: year built is 1900–1990",
      ],
      [
        { polarity: "must_have", field: "days_on_market", operator: "gte", value: { value: 14 } },
        "Must have: days on market ≥ 14",
      ],
      [
        { polarity: "must_have", field: "property_type", operator: "eq", value: { value: "condo" } },
        "Must have: property type is Condo",
      ],
      [
        {
          polarity: "must_have",
          field: "property_type",
          operator: "in",
          value: { values: ["condo", "townhouse"] },
        },
        "Must have: property type is Condo or Townhouse",
      ],
      [
        { polarity: "must_have", field: "status", operator: "eq", value: { value: "active" } },
        "Must have: status is For sale",
      ],
      [
        { polarity: "must_have", field: "state", operator: "in", value: { values: ["CA", "NY"] } },
        "Must have: state is CA or NY",
      ],
      [
        { polarity: "must_have", field: "zip", operator: "in", value: { values: ["94611", "94610"] } },
        "Must have: ZIP is 94611 or 94610",
      ],
      [
        { polarity: "must_have", field: "parking_spaces", operator: "eq", value: { value: 2 } },
        "Must have: parking spaces = 2",
      ],
    ];

    for (const [input, label] of [...first, ...second]) {
      expect(formatCriterion(rule(input))).toBe(label);
    }
    expect(
      formatCriterion(rule({ polarity: "must_not", field: "beds", operator: "gte", value: { value: 3 } })),
    ).toBe("Must not: beds ≥ 3");
    expect(
      formatCriterion(
        rule({
          polarity: "must_have",
          field: "property_type",
          operator: "in",
          value: { values: ["condo", "townhouse", "multi_family"] },
        }),
      ),
    ).toBe("Must have: property type is Condo, Townhouse, or Multi-family");
    expect(
      formatCriterion(
        rule({ polarity: "must_have", field: "property_type", operator: "eq", value: { value: "single_family" } }),
      ),
    ).toBe("Must have: property type is Single family");
    expect(
      formatCriterion(
        rule({ polarity: "must_have", field: "status", operator: "eq", value: { value: "off_market" } }),
      ),
    ).toBe("Must have: status is Off market");
    expect(
      formatCriterion(rule({ polarity: "must_have", field: "status", operator: "eq", value: { value: "unsure" } })),
    ).toBe("Must have: status is Not sure");
    expect(criteriaEmpty).toBe("No must-haves or must-nots yet.");
  });

  it("maps stored money to numbers and passes vector 1", async () => {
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
    expect(evaluateCriterion(rule(priceLte), loaded.home.facts)).toBe("pass");

    const created = await createCriterion(buyerId, searchId, priceLte);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const [stored] = await getDb().select().from(criteria).where(eq(criteria.id, created.criterionId));
    expect(stored?.value).toEqual({ value: 90000000 });
    expect(typeof (stored?.value as { value: unknown }).value).toBe("number");

    const again = await getHome(buyerId, searchId, saved.homeId);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.home.match.overall).toBe("pass");
    expect(again.home.match.criteria[0]?.result).toBe("pass");
    expect(again.home.match.criteria[0]?.label).toBe("Must have: price ≤ $900,000");
    expect(evaluateCriterion(rule(priceLte), { priceCents: again.home.facts.priceCents })).toBe("pass");
  });

  it("lets only the buyer create and delete criteria", async () => {
    const beds = { polarity: "must_have" as const, field: "beds" as const, operator: "gte" as const, value: { value: 3 } };
    expect(await createCriterion(partnerId, searchId, beds)).toEqual({ ok: false, code: "forbidden" });
    expect(await createCriterion(realtorId, searchId, beds)).toEqual({ ok: false, code: "forbidden" });
    expect(await createCriterion(null, searchId, beds)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await createCriterion(strangerId, searchId, beds)).toEqual({ ok: false, code: "not_found" });
    expect(await listCriteria(null, searchId)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await listCriteria(strangerId, searchId)).toEqual({ ok: false, code: "not_found" });

    const created = await createCriterion(buyerId, searchId, beds);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await deleteCriterion(partnerId, searchId, created.criterionId)).toEqual({ ok: false, code: "forbidden" });
    expect(await deleteCriterion(realtorId, searchId, crypto.randomUUID())).toEqual({ ok: false, code: "forbidden" });
    expect(await deleteCriterion(strangerId, searchId, created.criterionId)).toEqual({ ok: false, code: "not_found" });
    expect(await deleteCriterion(null, searchId, created.criterionId)).toEqual({ ok: false, code: "unauthenticated" });

    const partnerView = await listCriteria(partnerId, searchId);
    const realtorView = await listCriteria(realtorId, searchId);
    expect(partnerView.ok && partnerView.criteria.map((item) => item.id)).toEqual([created.criterionId]);
    expect(realtorView.ok && realtorView.criteria.map((item) => item.id)).toEqual([created.criterionId]);

    const other = await insertUser("other-buyer@example.com");
    const otherSearch = await createSearch(other.id, "Other");
    expect(otherSearch.ok).toBe(true);
    if (!otherSearch.ok) return;
    expect(await deleteCriterion(other.id, otherSearch.searchId, created.criterionId)).toEqual({
      ok: false,
      code: "not_found",
    });

    expect(await createCriterion(buyerId, searchId, { ...beds, operator: "between", value: { min: 1, max: 3 } })).toEqual({
      ok: false,
      code: "validation",
    });
    expect(
      await createCriterion(buyerId, searchId, {
        polarity: "must_have",
        field: "price",
        operator: "between",
        value: { min: 5, max: 1 },
      }),
    ).toEqual({ ok: false, code: "validation" });

    const city = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "city",
      operator: "eq",
      value: { value: "  Oakland  " },
    });
    expect(city.ok).toBe(true);
    if (!city.ok) return;
    const state = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "state",
      operator: "eq",
      value: { value: "ca" },
    });
    expect(state.ok).toBe(true);
    if (!state.ok) return;

    const listed = await listCriteria(buyerId, searchId);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.criteria.map((item) => item.position)).toEqual([0, 1, 2]);
    expect(listed.criteria.find((item) => item.id === city.criterionId)?.value).toEqual({ value: "Oakland" });
    expect(listed.criteria.find((item) => item.id === state.criterionId)?.value).toEqual({ value: "CA" });

    expect(await deleteCriterion(buyerId, searchId, created.criterionId)).toEqual({ ok: true });
    const next = await createCriterion(buyerId, searchId, {
      polarity: "must_have",
      field: "sqft",
      operator: "gte",
      value: { value: 1200 },
    });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    const after = await listCriteria(buyerId, searchId);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.criteria.find((item) => item.id === next.criterionId)?.position).toBe(3);
    expect(after.criteria.some((item) => item.position === 0)).toBe(false);

    for (let index = after.criteria.length; index < 40; index += 1) {
      const added = await createCriterion(buyerId, searchId, {
        polarity: "must_have",
        field: "beds",
        operator: "eq",
        value: { value: index % 5 },
      });
      expect(added.ok).toBe(true);
    }
    expect(
      await createCriterion(buyerId, searchId, { polarity: "must_have", field: "beds", operator: "eq", value: { value: 1 } }),
    ).toEqual({ ok: false, code: "criterion_cap" });
  });
});
