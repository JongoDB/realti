import { describe, expect, it } from "vitest";
import { blankBrief, type BuyerBrief } from "../../lib/brief/model";
import { parseBrief, storedTraits } from "../../lib/brief/parse";
import { scoreBrief, type BriefHome } from "../../lib/brief/score";

function brief(partial: Partial<BuyerBrief>): BuyerBrief {
  return { ...blankBrief, ...partial };
}

function home(partial: Partial<BriefHome> = {}): BriefHome {
  return {
    propertyType: null,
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
    expect(parsed.brief.excludeManufactured).toBe(false);
    expect(parseBrief({ minAcres: 0 }).ok).toBe(false);
    expect(parseBrief({ minBeds: true }).ok).toBe(false);
    expect(storedTraits({ road: "nope" })).toEqual({});
    expect(storedTraits(null)).toEqual({});
  });
});
