import { describe, expect, it } from "vitest";
import { blankBrief, starterBrief, type BuyerBrief } from "../../lib/brief/model";
import { normalizeTraits, parseBrief, storedTraits } from "../../lib/brief/parse";
import { scoreBrief, type BriefHome } from "../../lib/brief/score";

function brief(partial: Partial<BuyerBrief>): BuyerBrief {
  return { ...blankBrief, ...partial };
}

function home(partial: Partial<BriefHome> = {}): BriefHome {
  return {
    propertyType: null,
    status: null,
    lotSqft: null,
    sqft: null,
    beds: null,
    baths: null,
    priceCents: null,
    hoaMonthlyCents: null,
    ...partial,
    traits: { ...partial.traits },
  };
}

describe("docs/specs/buyer-brief.md", () => {
  it("rules a home out when a known required fact fails, and a bonus hit does not save it", () => {
    const scored = scoreBrief(
      brief({ minBeds: 3, bonusOutbuilding: true }),
      home({ beds: 1, traits: { outbuilding: true } }),
    );
    expect(scored.pile).toBe("ruled");
    expect(scored.fitLabel).toBe("0 of 1");
    expect(scored.bonusLabel).toBe("1 of 1 extras");
    expect(scored.firstFailLabel).toBe("Beds at least 3");
    expect(scored.rules.find((rule) => rule.kind === "bonus")?.result).toBe("pass");
  });

  it("keeps an unknown required fact in check, and a bonus miss does not rule a home out", () => {
    const unknown = scoreBrief(brief({ minBeds: 3 }), home({ beds: null }));
    expect(unknown.pile).toBe("check");
    expect(unknown.fitLabel).toBe("0 of 1");
    expect(unknown.firstFailLabel).toBeNull();

    const miss = scoreBrief(
      brief({ minBeds: 3, bonusOutbuilding: true }),
      home({ beds: 3, traits: { outbuilding: false } }),
    );
    expect(miss.pile).toBe("worth");
    expect(miss.fitLabel).toBe("1 of 1");
    expect(miss.bonusLabel).toBe("0 of 1 extras");
    expect(miss.rules.find((rule) => rule.kind === "bonus")?.result).toBe("miss");
  });

  it("compares acres from lot square feet and treats a quiet road as the only passing road", () => {
    const acres = brief({ minAcres: 1 });
    expect(scoreBrief(acres, home({ lotSqft: 43560 })).rules[0]?.result).toBe("pass");
    expect(scoreBrief(acres, home({ lotSqft: 43559 })).rules[0]?.result).toBe("fail");
    expect(scoreBrief(acres, home({ lotSqft: null })).pile).toBe("check");

    const road = brief({ quietRoad: true });
    expect(scoreBrief(road, home({ traits: { road: "quiet" } })).pile).toBe("worth");
    expect(scoreBrief(road, home({ traits: { road: "moderate" } })).pile).toBe("ruled");
    expect(scoreBrief(road, home({ traits: { road: "highway" } })).pile).toBe("ruled");
  });

  it("passes no HOA from presence, then from a zero fee, and leaves both empty unknown", () => {
    const hoa = brief({ hoaNone: true });
    expect(scoreBrief(hoa, home({ traits: { hoa: "none" }, hoaMonthlyCents: 2500 })).pile).toBe("worth");
    expect(scoreBrief(hoa, home({ traits: { hoa: "yes" } })).pile).toBe("ruled");
    expect(scoreBrief(hoa, home({ hoaMonthlyCents: 0 })).pile).toBe("worth");
    expect(scoreBrief(hoa, home({ hoaMonthlyCents: 2500 })).pile).toBe("ruled");
    expect(scoreBrief(hoa, home()).pile).toBe("check");
  });

  it("leaves the pile unscored when every required rule is off", () => {
    const scored = scoreBrief(brief({ bonusFenced: true }), home({ traits: { fenced: true } }));
    expect(scored.pile).toBe("unscored");
    expect(scored.fitLabel).toBeNull();
    expect(scored.bonusLabel).toBe("1 of 1 extras");
  });

  it("parses a brief from known keys and drops a corrupt trait object", () => {
    const parsed = parseBrief({ minBeds: 3, minAcres: null, extra: "ignored" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.brief.minBeds).toBe(3);
    expect(parsed.brief.minAcres).toBeNull();
    expect(parsed.brief.allowedPropertyTypes).toBeNull();
    expect(parsed.brief.allowedStatuses).toBeNull();
    expect(parseBrief({ minAcres: 0 }).ok).toBe(false);
    expect(parseBrief({ minBeds: true }).ok).toBe(false);
    expect(storedTraits({ road: "nope" })).toEqual({});
    expect(storedTraits(null)).toEqual({});
  });

  it("treats home type as the types you will consider", () => {
    const legacy = parseBrief({ excludeManufactured: true });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.brief.allowedPropertyTypes).toEqual([
      "single_family",
      "condo",
      "townhouse",
      "multi_family",
      "land",
      "other",
    ]);
    const cleared = parseBrief({ excludeManufactured: false });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.brief.allowedPropertyTypes).toBeNull();
    const chosen = parseBrief({ excludeManufactured: true, allowedPropertyTypes: ["condo"] });
    expect(chosen.ok).toBe(true);
    if (!chosen.ok) return;
    expect(chosen.brief.allowedPropertyTypes).toEqual(["condo"]);
    expect(parseBrief({ allowedPropertyTypes: [] }).ok && parseBrief({ allowedPropertyTypes: [] })).toMatchObject({
      ok: true,
      brief: { allowedPropertyTypes: null },
    });
    expect(parseBrief({ allowedPropertyTypes: ["castle"] }).ok).toBe(false);
    expect(parseBrief({ excludeManufactured: "yes" }).ok).toBe(false);

    const manufactured = scoreBrief(
      brief({ allowedPropertyTypes: ["single_family", "condo"] }),
      home({ propertyType: "manufactured" }),
    );
    expect(manufactured.pile).toBe("ruled");
    expect(manufactured.firstFailLabel).toBe("Home type is Single family or Condo");
    const open = scoreBrief(brief({ allowedPropertyTypes: ["single_family"] }), home({ propertyType: null }));
    expect(open.pile).toBe("check");
    expect(open.rules[0]?.result).toBe("unknown");
    expect(scoreBrief(brief({}), home({ propertyType: "manufactured" })).pile).toBe("unscored");

    const status = scoreBrief(brief({ allowedStatuses: ["active", "pending"] }), home({ status: "sold" }));
    expect(status.pile).toBe("ruled");
    expect(status.firstFailLabel).toBe("Listing status is For sale or Pending");
    expect(scoreBrief(brief({ allowedStatuses: ["active"] }), home({ status: null })).pile).toBe("check");
    expect(scoreBrief(brief({ minPriceCents: 20_000_000 }), home({ priceCents: 10_000_000 })).firstFailLabel).toBe(
      "Price at least $200,000",
    );
  });

  it("compares year, days on market, HOA, and tax to the numbers on the home", () => {
    const rules = brief({
      minYearBuilt: 1990,
      maxYearBuilt: 2020,
      minDaysOnMarket: 14,
      maxDaysOnMarket: 90,
      maxHoaMonthlyCents: 20_000,
      maxTaxAnnualCents: 400_000,
    });
    const pass = scoreBrief(
      rules,
      home({ yearBuilt: 2001, daysOnMarket: 30, hoaMonthlyCents: 15_000, taxAnnualCents: 300_000 }),
    );
    expect(pass.pile).toBe("worth");
    expect(scoreBrief(rules, home({ yearBuilt: 1989, daysOnMarket: 30, hoaMonthlyCents: 0, taxAnnualCents: 0 })).firstFailLabel).toBe(
      "Year built at least 1990",
    );
    expect(scoreBrief(rules, home({ yearBuilt: 2021, daysOnMarket: 30, hoaMonthlyCents: 0, taxAnnualCents: 0 })).rules.find((rule) => rule.key === "maxYearBuilt")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ yearBuilt: 2000, daysOnMarket: 13, hoaMonthlyCents: 0, taxAnnualCents: 0 })).rules.find((rule) => rule.key === "minDaysOnMarket")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ yearBuilt: 2000, daysOnMarket: 91, hoaMonthlyCents: 0, taxAnnualCents: 0 })).rules.find((rule) => rule.key === "maxDaysOnMarket")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ yearBuilt: 2000, daysOnMarket: 30, hoaMonthlyCents: 25_000, taxAnnualCents: 0 })).rules.find((rule) => rule.key === "maxHoaMonthlyCents")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ yearBuilt: 2000, daysOnMarket: 30, hoaMonthlyCents: 0, taxAnnualCents: 400_001 })).rules.find((rule) => rule.key === "maxTaxAnnualCents")?.result).toBe("fail");
    expect(scoreBrief(rules, home()).pile).toBe("check");
    expect(scoreBrief(brief({ maxHoaMonthlyCents: 0 }), home({ traits: { hoa: "none" } })).pile).toBe("worth");
    expect(scoreBrief(brief({ maxHoaMonthlyCents: 0 }), home({ traits: { hoa: "yes" } })).pile).toBe("check");
    expect(scoreBrief(brief({ minGarageStalls: 2 }), home({ parkingSpaces: 2 })).pile).toBe("worth");
    expect(scoreBrief(brief({ minGarageStalls: 2 }), home({ garage: false })).pile).toBe("ruled");
    expect(parseBrief({ minYearBuilt: 1699 }).ok).toBe(false);
    expect(parseBrief({ minDaysOnMarket: 0 }).ok).toBe(false);
    expect(parseBrief({ maxHoaMonthlyCents: 0 }).ok).toBe(true);
  });

  it("caps size and price per sqft with the numbers on the home, and counts parking apart from the garage", () => {
    const rules = brief({
      maxBeds: 4,
      maxBaths: 2,
      maxSqft: 2000,
      maxAcres: 0.25,
      maxPricePerSqftCents: 20_000,
      minParkingSpaces: 1,
    });
    const pass = scoreBrief(
      rules,
      home({
        beds: 4,
        baths: 2,
        sqft: 2000,
        lotSqft: 10890,
        priceCents: 40_000_000,
        parkingSpaces: 1,
      }),
    );
    expect(pass.pile).toBe("worth");
    expect(scoreBrief(rules, home({ beds: 5, baths: 2, sqft: 2000, lotSqft: 10890, priceCents: 40_000_000, parkingSpaces: 1 })).firstFailLabel).toBe(
      "Beds at most 4",
    );
    expect(scoreBrief(rules, home({ beds: 3, baths: 2.5, sqft: 1800, lotSqft: 10000, priceCents: 30_000_000, parkingSpaces: 2 })).rules.find((rule) => rule.key === "maxBaths")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ beds: 3, baths: 2, sqft: 2001, lotSqft: 10000, priceCents: 30_000_000, parkingSpaces: 2 })).rules.find((rule) => rule.key === "maxSqft")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ beds: 3, baths: 2, sqft: 1800, lotSqft: 10891, priceCents: 30_000_000, parkingSpaces: 2 })).rules.find((rule) => rule.key === "maxAcres")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ beds: 3, baths: 2, sqft: 1000, lotSqft: 10000, priceCents: 20_000_100, parkingSpaces: 2 })).firstFailLabel).toBe(
      "Price per sqft at most $200",
    );
    expect(scoreBrief(rules, home({ beds: 3, baths: 2, sqft: null, lotSqft: 10000, priceCents: 20_000_000, parkingSpaces: 2 })).pile).toBe("check");
    expect(scoreBrief(rules, home({ beds: 3, baths: 2, sqft: 1800, lotSqft: 10000, priceCents: 30_000_000, parkingSpaces: null, traits: { garageStalls: 2 } })).rules.find((rule) => rule.key === "minParkingSpaces")?.result).toBe("unknown");
    expect(parseBrief({ maxBeds: 0 }).ok).toBe(true);
    expect(parseBrief({ maxBeds: 1.5 }).ok).toBe(false);
    expect(parseBrief({ maxAcres: 0 }).ok).toBe(false);
    expect(parseBrief({ maxPricePerSqftCents: 0 }).ok).toBe(false);
    expect(parseBrief({ minPricePerSqftCents: 0 }).ok).toBe(false);
    expect(parseBrief({ minParkingSpaces: 0 }).ok).toBe(false);
  });

  it("requires a minimum price per sqft, and leaves that minimum off until set", () => {
    const rules = brief({ minPricePerSqftCents: 15_000 });
    const pass = scoreBrief(rules, home({ sqft: 1000, priceCents: 15_000_000 }));
    expect(pass.rules.find((rule) => rule.key === "minPricePerSqftCents")?.result).toBe("pass");
    expect(pass.rules.find((rule) => rule.key === "minPricePerSqftCents")?.label).toBe("Price per sqft at least $150");
    expect(scoreBrief(rules, home({ sqft: 1000, priceCents: 14_999_999 })).rules.find((rule) => rule.key === "minPricePerSqftCents")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ sqft: null, priceCents: 15_000_000 })).rules.find((rule) => rule.key === "minPricePerSqftCents")?.result).toBe("unknown");
    expect(scoreBrief(rules, home({ sqft: 0, priceCents: 15_000_000 })).rules.find((rule) => rule.key === "minPricePerSqftCents")?.result).toBe("unknown");
    expect(scoreBrief(rules, home({ sqft: 1000, priceCents: null })).rules.find((rule) => rule.key === "minPricePerSqftCents")?.result).toBe("unknown");
    expect(
      scoreBrief(brief({ minPricePerSqftCents: 10_000_000_000 }), home({ sqft: 1_000_000, priceCents: Number.MAX_SAFE_INTEGER })).rules.find(
        (rule) => rule.key === "minPricePerSqftCents",
      )?.result,
    ).toBe("fail");
    expect(parseBrief({ minPricePerSqftCents: 1 }).ok).toBe(true);
    const absent = parseBrief({});
    if (!absent.ok) throw new Error("empty brief");
    expect(absent.brief.minPricePerSqftCents).toBeNull();
  });

  it("matches city, state, and ZIP on the home, and leaves the starter at 3 of 7", () => {
    const rules = brief({
      allowedCities: ["Columbus", "Grove City"],
      allowedStates: ["OH"],
      allowedZips: ["43204", "43219"],
    });
    const pass = scoreBrief(rules, home({ city: " columbus ", state: "oh", zip: "43204-1234" }));
    expect(pass.pile).toBe("worth");
    expect(pass.rules.map((rule) => rule.label)).toEqual([
      "City is Columbus or Grove City",
      "State is OH",
      "ZIP is 43204 or 43219",
    ]);
    expect(scoreBrief(rules, home({ city: "Dublin", state: "OH", zip: "43204" })).firstFailLabel).toBe(
      "City is Columbus or Grove City",
    );
    expect(scoreBrief(rules, home({ city: "Columbus", state: "KY", zip: "43204" })).rules.find((rule) => rule.key === "allowedStates")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ city: "Grove City", state: "OH", zip: "43230" })).rules.find((rule) => rule.key === "allowedZips")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ city: "Grove", state: "OH", zip: "43204" })).rules.find((rule) => rule.key === "allowedCities")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ state: "OH", zip: "43204" })).pile).toBe("check");
    expect(scoreBrief(rules, home({ city: "Columbus", zip: "43204" })).rules.find((rule) => rule.key === "allowedStates")?.result).toBe("unknown");
    expect(scoreBrief(rules, home({ city: "Columbus", state: "OH" })).rules.find((rule) => rule.key === "allowedZips")?.result).toBe("unknown");

    const parsed = parseBrief({
      allowedCities: ["  Grove   City ", "grove city", "Columbus"],
      allowedStates: ["oh", "OH"],
      allowedZips: ["43204-1234", "43204"],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.brief.allowedCities).toEqual(["Grove City", "Columbus"]);
      expect(parsed.brief.allowedStates).toEqual(["OH"]);
      expect(parsed.brief.allowedZips).toEqual(["43204"]);
    }
    expect(parseBrief({ allowedCities: ["43204"] }).ok).toBe(false);
    expect(parseBrief({ allowedStates: ["Ohio"] }).ok).toBe(false);
    expect(parseBrief({ allowedZips: ["4320"] }).ok).toBe(false);
    expect(parseBrief({}).ok).toBe(true);
    if (parseBrief({}).ok) expect(parseBrief({})).toMatchObject({ brief: { allowedCities: null, allowedStates: null, allowedZips: null } });

    const starter = scoreBrief(
      starterBrief,
      home({
        priceCents: 16_490_000,
        beds: 3,
        baths: 1,
        sqft: 1219,
        lotSqft: 4356,
        propertyType: "single_family",
        city: "Columbus",
        state: "OH",
        zip: "43204",
      }),
    );
    expect(starter.fitLabel).toBe("3 of 7");
    expect(starter.rules.some((rule) => rule.key.startsWith("allowed"))).toBe(true);
    expect(starter.rules.some((rule) => rule.key === "allowedCities" || rule.key === "allowedStates" || rule.key === "allowedZips")).toBe(false);
    expect(starter.rules.some((rule) => rule.key === "minStories" || rule.key === "maxStories")).toBe(false);
    expect(starter.rules.some((rule) => rule.key === "maxGarageStalls" || rule.key === "maxParkingSpaces")).toBe(false);
    expect(starter.rules.some((rule) => rule.key === "minPricePerSqftCents" || rule.key === "maxPricePerSqftCents")).toBe(false);
    expect(starterBrief.minStories).toBeNull();
    expect(starterBrief.maxStories).toBeNull();
    expect(starterBrief.maxGarageStalls).toBeNull();
    expect(starterBrief.maxParkingSpaces).toBeNull();
    expect(starterBrief.minPricePerSqftCents).toBeNull();
    expect(starterBrief.maxPricePerSqftCents).toBeNull();
  });

  it("caps garage stalls and parking spaces, and leaves both maximums off until set", () => {
    const rules = brief({ maxGarageStalls: 1, maxParkingSpaces: 2 });
    const pass = scoreBrief(rules, home({ parkingSpaces: 2, traits: { garageStalls: 1 } }));
    expect(pass.rules.find((rule) => rule.key === "maxGarageStalls")?.result).toBe("pass");
    expect(pass.rules.find((rule) => rule.key === "maxParkingSpaces")?.result).toBe("pass");
    expect(pass.rules.find((rule) => rule.key === "maxGarageStalls")?.label).toBe("Garage at most 1 stalls");
    expect(scoreBrief(rules, home({ parkingSpaces: 2, traits: { garageStalls: 2 } })).rules.find((rule) => rule.key === "maxGarageStalls")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ parkingSpaces: 3, traits: { garageStalls: 1 } })).rules.find((rule) => rule.key === "maxParkingSpaces")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ traits: { garageStalls: 1 } })).rules.find((rule) => rule.key === "maxParkingSpaces")?.result).toBe("unknown");
    expect(scoreBrief(brief({ maxGarageStalls: 1 }), home()).rules.find((rule) => rule.key === "maxGarageStalls")?.result).toBe("unknown");
    expect(scoreBrief(brief({ maxGarageStalls: 0 }), home({ garage: false })).pile).toBe("worth");
    expect(scoreBrief(brief({ maxParkingSpaces: 0 }), home({ parkingSpaces: 0 })).pile).toBe("worth");
    expect(parseBrief({ maxGarageStalls: 0, maxParkingSpaces: 0 }).ok).toBe(true);
    expect(parseBrief({ maxGarageStalls: 31 }).ok).toBe(false);
    expect(parseBrief({ maxParkingSpaces: 0.5 }).ok).toBe(true);
    expect(parseBrief({ maxParkingSpaces: 0.2 }).ok).toBe(false);
  });

  it("compares the stories number the buyer stored, and leaves a missing number unknown", () => {
    const rules = brief({ minStories: 2, maxStories: 2 });
    const pass = scoreBrief(rules, home({ traits: { stories: 2 } }));
    expect(pass.rules.find((rule) => rule.key === "minStories")?.result).toBe("pass");
    expect(pass.rules.find((rule) => rule.key === "maxStories")?.result).toBe("pass");
    expect(pass.rules.find((rule) => rule.key === "minStories")?.label).toBe("Stories at least 2");
    expect(scoreBrief(rules, home({ traits: { stories: 1 } })).rules.find((rule) => rule.key === "minStories")?.result).toBe("fail");
    expect(scoreBrief(rules, home({ traits: { stories: 3 } })).rules.find((rule) => rule.key === "maxStories")?.result).toBe("fail");
    expect(scoreBrief(rules, home()).rules.find((rule) => rule.key === "minStories")?.result).toBe("unknown");
    expect(parseBrief({ minStories: 1, maxStories: 50 }).ok).toBe(true);
    expect(parseBrief({ minStories: 0 }).ok).toBe(false);
    expect(parseBrief({ maxStories: 51 }).ok).toBe(false);
    expect(parseBrief({ minStories: 1.5 }).ok).toBe(false);
    const stored = normalizeTraits({ stories: 2 });
    expect(stored.ok).toBe(true);
    if (stored.ok) expect(stored.traits.stories).toBe(2);
    expect(normalizeTraits({ stories: 0 }).ok).toBe(false);
    expect(normalizeTraits({ stories: null })).toMatchObject({ ok: true, traits: {} });
  });
});
