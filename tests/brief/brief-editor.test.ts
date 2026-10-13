import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  addTags,
  briefFromDraft,
  briefSentences,
  countChanges,
  draftFromBrief,
  maskNumberText,
  moreRuleKeys,
  moreRulesSet,
  numberText,
  rangePresets,
  rangeText,
  readNumber,
  removeTag,
  roomChoice,
  roomChoices,
  roomChoiceValue,
  setField,
  toggleChoice,
} from "../../components/realti/brief/brief-state";
import { readBrief, saveBrief } from "../../lib/brief/commands";
import { blankBrief, starterBrief, type BuyerBrief } from "../../lib/brief/model";
import { parseBrief } from "../../lib/brief/parse";
import { getDb } from "../../lib/db/client";
import { searches } from "../../lib/db/schema";
import { resetApp } from "../helpers/db";
import { seedRichHousehold } from "../ui/session";

// Every rule set, including values the controls don't offer as a preset (6+ beds, 2.5+ baths, 0+
// garage stalls) and the older trait flags, so nothing in the stored shape is out of reach.
const everyRule: BuyerBrief = {
  allowedPropertyTypes: ["single_family", "townhouse", "other"],
  allowedStatuses: ["active", "contingent"],
  allowedCities: ["Mooresville", "China Grove"],
  allowedStates: ["NC", "SC"],
  allowedZips: ["28115", "28023"],
  minAcres: 1.5,
  maxAcres: 20,
  minSqft: 1700,
  maxSqft: 4200,
  minBeds: 6,
  maxBeds: 8,
  minBaths: 2.5,
  maxBaths: 5,
  minParkingSpaces: 1.5,
  maxParkingSpaces: 0,
  minStories: 1,
  maxStories: 2,
  minPriceCents: 25_000_000,
  minPricePerSqftCents: 15_050,
  maxPricePerSqftCents: 40_000,
  minYearBuilt: 1950,
  maxYearBuilt: 2024,
  minDaysOnMarket: 1,
  maxDaysOnMarket: 90,
  maxHoaMonthlyCents: 0,
  maxTaxAnnualCents: 450_000,
  requireForcedAir: true,
  foundationCrawlOrBasement: true,
  minGarageStalls: 0,
  maxGarageStalls: 3,
  neighborsNoneOrMinimal: true,
  hoaNone: true,
  noSubdivision: true,
  outsideCity: true,
  carpetNoneOrMinimal: true,
  quietRoad: true,
  maxPriceCents: 60_000_050,
  bonusOutbuilding: true,
  bonusFenced: true,
  bonusFinishedBasement: true,
  bonusAppliances: true,
};

async function storedRow(searchId: string) {
  const [row] = await getDb().select({ brief: searches.brief }).from(searches).where(eq(searches.id, searchId));
  return row?.brief;
}

describe("docs/specs/ui-overhaul.md", () => {
  it("loads the rich seed's brief into the editor and saves back exactly what was stored", async () => {
    await resetApp();
    const rich = await seedRichHousehold();
    const stored = await readBrief(rich.searchId);
    if (!stored) throw new Error("the rich seed saves a brief");
    const row = await storedRow(rich.searchId);

    const draft = draftFromBrief(stored);
    expect(countChanges(stored, draft)).toBe(0);
    const serialized = briefFromDraft(draft);
    expect(serialized).toEqual(stored);
    expect(parseBrief(serialized)).toEqual({ ok: true, brief: stored });

    expect(await saveBrief(rich.users.buyer, rich.searchId, JSON.parse(JSON.stringify(serialized)))).toEqual({
      ok: true,
    });
    expect(await storedRow(rich.searchId)).toEqual(row);
  });

  it("round-trips a brief with every rule set, and the draft is a copy", () => {
    const draft = draftFromBrief(everyRule);
    expect(briefFromDraft(draft)).toEqual(everyRule);
    expect(parseBrief(briefFromDraft(draft))).toEqual({ ok: true, brief: everyRule });
    draft.allowedCities?.push("Concord");
    expect(everyRule.allowedCities).toEqual(["Mooresville", "China Grove"]);
    expect(briefFromDraft(draftFromBrief(blankBrief))).toEqual(blankBrief);
    expect(briefFromDraft(draftFromBrief(starterBrief))).toEqual(starterBrief);
  });

  it("sets the room minimums from segmented choices and keeps a stored value no preset has", () => {
    expect(roomChoices("minBeds", 3).map((choice) => choice.label)).toEqual(["Any", "1+", "2+", "3+", "4+", "5+"]);
    expect(roomChoices("minBaths", null).map((choice) => choice.label)).toEqual(["Any", "1+", "1.5+", "2+", "3+", "4+"]);
    expect(roomChoices("minGarageStalls", 2).map((choice) => choice.label)).toEqual(["Any", "1+", "2+", "3+"]);
    // A stored 6 beds, 2.5 baths, or 0 stalls shows as its own choice, so loading never changes it.
    expect(roomChoices("minBeds", 6).map((choice) => choice.label)).toEqual(["Any", "1+", "2+", "3+", "4+", "5+", "6+"]);
    expect(roomChoices("minBaths", 2.5).map((choice) => choice.label)).toEqual([
      "Any",
      "1+",
      "1.5+",
      "2+",
      "2.5+",
      "3+",
      "4+",
    ]);
    expect(roomChoices("minGarageStalls", 0).map((choice) => choice.label)).toEqual(["Any", "0+", "1+", "2+", "3+"]);

    expect(roomChoice(null)).toBe("any");
    expect(roomChoice(1.5)).toBe("1.5");
    expect(roomChoiceValue("any")).toBeNull();
    expect(roomChoiceValue("1.5")).toBe(1.5);

    const draft = draftFromBrief(starterBrief);
    const beds = setField(draft, "minBeds", roomChoiceValue("4"));
    expect(beds.minBeds).toBe(4);
    expect(draft.minBeds).toBe(3);
    expect(setField(beds, "minBeds", roomChoiceValue("any")).minBeds).toBeNull();
    expect(briefFromDraft(setField(draft, "minGarageStalls", null)).minGarageStalls).toBeNull();
  });

  it("sets price, living area, and lot from a preset or typed text with a mask", () => {
    expect(rangePresets.price.slice(0, 10)).toEqual([
      10_000_000, 20_000_000, 30_000_000, 40_000_000, 50_000_000, 60_000_000, 70_000_000, 80_000_000, 90_000_000,
      100_000_000,
    ]);
    // $100k steps to $1M, then $250k steps.
    expect(rangePresets.price.slice(10, 13)).toEqual([125_000_000, 150_000_000, 175_000_000]);
    expect(rangeText("maxPriceCents", 60_000_000)).toBe("$600,000");
    expect(rangeText("minPriceCents", null)).toBe("No min");
    expect(rangeText("maxPriceCents", null)).toBe("No max");
    expect(rangeText("minSqft", 1700)).toBe("1,700 sqft");
    expect(rangeText("minAcres", 1)).toBe("1 acre");
    expect(rangeText("maxAcres", 2.5)).toBe("2.5 acres");

    expect(readNumber("maxPriceCents", "$650,000")).toEqual({ ok: true, value: 65_000_000 });
    expect(readNumber("maxPriceCents", "650000.5")).toEqual({ ok: true, value: 65_000_050 });
    expect(readNumber("maxPriceCents", "")).toEqual({ ok: true, value: null });
    expect(readNumber("minPriceCents", "0")).toEqual({ ok: false });
    expect(readNumber("minPriceCents", "12.345")).toEqual({ ok: false });
    expect(readNumber("minSqft", "1,700")).toEqual({ ok: true, value: 1700 });
    expect(readNumber("minSqft", "1700.5")).toEqual({ ok: false });
    expect(readNumber("minAcres", "0.5")).toEqual({ ok: true, value: 0.5 });
    expect(readNumber("minAcres", "0")).toEqual({ ok: false });
    expect(readNumber("minAcres", "abc")).toEqual({ ok: false });

    expect(numberText("maxPriceCents", 60_000_000)).toBe("600,000");
    expect(numberText("maxPriceCents", 60_000_050)).toBe("600,000.50");
    expect(numberText("minSqft", 1700)).toBe("1,700");
    expect(numberText("minAcres", 0.25)).toBe("0.25");
    expect(numberText("minYearBuilt", 2000)).toBe("2000");
    expect(numberText("maxPriceCents", null)).toBe("");

    expect(maskNumberText("maxPriceCents", "600000")).toBe("600,000");
    expect(maskNumberText("maxPriceCents", "$1234.567")).toBe("1,234.56");
    expect(maskNumberText("minSqft", "17a00")).toBe("1,700");
    expect(maskNumberText("minYearBuilt", "19,99")).toBe("1999");
    expect(maskNumberText("minAcres", "1.25.")).toBe("1.25");

    const draft = setField(draftFromBrief(starterBrief), "minPriceCents", 30_000_000);
    expect(briefFromDraft(draft).minPriceCents).toBe(30_000_000);
  });

  it("toggles home type and status chips in model order, and all off means any", () => {
    let draft = draftFromBrief({ ...blankBrief, allowedPropertyTypes: ["single_family"] });
    draft = toggleChoice(draft, "allowedPropertyTypes", "land");
    draft = toggleChoice(draft, "allowedPropertyTypes", "condo");
    expect(briefFromDraft(draft).allowedPropertyTypes).toEqual(["single_family", "condo", "land"]);
    for (const value of ["single_family", "condo", "land"] as const) {
      draft = toggleChoice(draft, "allowedPropertyTypes", value);
    }
    expect(briefFromDraft(draft).allowedPropertyTypes).toBeNull();

    draft = toggleChoice(draft, "allowedStatuses", "pending");
    draft = toggleChoice(draft, "allowedStatuses", "active");
    expect(briefFromDraft(draft).allowedStatuses).toEqual(["active", "pending"]);
    draft = toggleChoice(toggleChoice(draft, "allowedStatuses", "active"), "allowedStatuses", "pending");
    expect(briefFromDraft(draft).allowedStatuses).toBeNull();
  });

  it("adds city, state, and ZIP tags on Enter or a comma, skips repeats, and refuses bad ones", () => {
    let draft = draftFromBrief(blankBrief);
    let added = addTags(draft, "allowedCities", "Mooresville");
    expect(added).toMatchObject({ rest: "", error: null });
    draft = added.draft;
    added = addTags(draft, "allowedCities", "  salisbury , China   Grove,MOORESVILLE");
    expect(added.error).toBeNull();
    draft = added.draft;
    expect(draft.allowedCities).toEqual(["Mooresville", "salisbury", "China Grove"]);

    added = addTags(draft, "allowedCities", "Concord, 1234");
    expect(added).toMatchObject({ rest: "1234", error: "invalid" });
    expect(added.draft.allowedCities).toEqual(["Mooresville", "salisbury", "China Grove", "Concord"]);

    draft = removeTag(added.draft, "allowedCities", "salisbury");
    expect(draft.allowedCities).toEqual(["Mooresville", "China Grove", "Concord"]);
    for (const city of ["Mooresville", "China Grove", "Concord"]) draft = removeTag(draft, "allowedCities", city);
    expect(briefFromDraft(draft).allowedCities).toBeNull();

    added = addTags(draft, "allowedStates", "nc sc,  NC");
    expect(added.draft.allowedStates).toEqual(["NC", "SC"]);
    expect(addTags(added.draft, "allowedStates", "Carolina")).toMatchObject({ rest: "Carolina", error: "invalid" });

    added = addTags(added.draft, "allowedZips", "28115-1234 28023");
    expect(added.draft.allowedZips).toEqual(["28115", "28023"]);
    expect(addTags(added.draft, "allowedZips", "2811")).toMatchObject({ rest: "2811", error: "invalid" });

    const twenty = Array.from({ length: 20 }, (_, index) => `Town ${String.fromCharCode(65 + index)}`);
    const full = draftFromBrief({ ...blankBrief, allowedCities: twenty });
    expect(addTags(full, "allowedCities", "Concord")).toMatchObject({ rest: "Concord", error: "full" });
    expect(parseBrief(briefFromDraft(added.draft)).ok).toBe(true);
  });

  it("turns must-have and nice-to-have switches on and off", () => {
    let draft = draftFromBrief(starterBrief);
    draft = setField(draft, "quietRoad", true);
    draft = setField(draft, "bonusFenced", true);
    expect(briefFromDraft(draft)).toMatchObject({ quietRoad: true, bonusFenced: true });
    expect(countChanges(starterBrief, draft)).toBe(2);
    draft = setField(setField(draft, "quietRoad", false), "bonusFenced", false);
    expect(briefFromDraft(draft)).toEqual(starterBrief);
  });

  it("reads More rules numbers and counts the rules set there", () => {
    expect(moreRuleKeys).toEqual([
      "maxBeds",
      "maxBaths",
      "maxGarageStalls",
      "minParkingSpaces",
      "maxParkingSpaces",
      "minStories",
      "maxStories",
      "minPricePerSqftCents",
      "maxPricePerSqftCents",
      "minYearBuilt",
      "maxYearBuilt",
      "minDaysOnMarket",
      "maxDaysOnMarket",
      "maxHoaMonthlyCents",
      "maxTaxAnnualCents",
    ]);
    expect(moreRulesSet(starterBrief)).toBe(0);
    expect(moreRulesSet(everyRule)).toBe(15);

    expect(readNumber("maxBaths", "2.5")).toEqual({ ok: true, value: 2.5 });
    expect(readNumber("maxBaths", "2.25")).toEqual({ ok: false });
    expect(readNumber("maxGarageStalls", "0")).toEqual({ ok: true, value: 0 });
    expect(readNumber("minParkingSpaces", "0")).toEqual({ ok: false });
    expect(readNumber("maxParkingSpaces", "0")).toEqual({ ok: true, value: 0 });
    expect(readNumber("minStories", "51")).toEqual({ ok: false });
    expect(readNumber("minYearBuilt", "1699")).toEqual({ ok: false });
    expect(readNumber("maxYearBuilt", "2024")).toEqual({ ok: true, value: 2024 });
    expect(readNumber("maxDaysOnMarket", "0")).toEqual({ ok: true, value: 0 });
    expect(readNumber("minDaysOnMarket", "0")).toEqual({ ok: false });
    expect(readNumber("maxHoaMonthlyCents", "0")).toEqual({ ok: true, value: 0 });
    expect(readNumber("maxHoaMonthlyCents", "$45.50")).toEqual({ ok: true, value: 4550 });
    expect(readNumber("minPricePerSqftCents", "200")).toEqual({ ok: true, value: 20_000 });

    const draft = setField(setField(draftFromBrief(starterBrief), "minYearBuilt", 1990), "maxHoaMonthlyCents", 0);
    expect(moreRulesSet(draft)).toBe(2);
    expect(briefFromDraft(draft)).toMatchObject({ minYearBuilt: 1990, maxHoaMonthlyCents: 0 });
  });

  it("counts unsaved changes per rule, and per chip or tag", () => {
    let draft = draftFromBrief(starterBrief);
    expect(countChanges(starterBrief, draft)).toBe(0);
    draft = setField(draft, "minBeds", 4);
    expect(countChanges(starterBrief, draft)).toBe(1);
    draft = toggleChoice(draft, "allowedPropertyTypes", "manufactured");
    draft = toggleChoice(draft, "allowedPropertyTypes", "condo");
    expect(countChanges(starterBrief, draft)).toBe(3);
    draft = addTags(draft, "allowedCities", "Mooresville, Salisbury").draft;
    expect(countChanges(starterBrief, draft)).toBe(5);
    // Undoing a change by hand takes it off the count.
    draft = setField(draft, "minBeds", 3);
    draft = toggleChoice(draft, "allowedPropertyTypes", "condo");
    expect(countChanges(starterBrief, draft)).toBe(3);
  });

  it("describes the brief card by card for the read-only view, in the scoring words", () => {
    const sentences = briefSentences(everyRule);
    expect(sentences.price).toEqual(["Price at least $250,000", "Price at most $600,000.50"]);
    expect(sentences.rooms).toEqual(["Beds at least 6", "Baths at least 2.5", "Garage at least 0 stalls"]);
    expect(sentences.size).toEqual([
      "Living area at least 1,700 sqft",
      "Living area at most 4,200 sqft",
      "Lot at least 1.5 acres",
      "Lot at most 20 acres",
    ]);
    expect(sentences.homeType).toEqual(["Home type is Single family, Townhouse, or Other"]);
    expect(sentences.status).toEqual(["Listing status is For sale or Contingent"]);
    expect(sentences.where).toEqual(["City is Mooresville or China Grove", "State is NC or SC", "ZIP is 28115 or 28023"]);
    expect(sentences.mustHave).toHaveLength(8);
    expect(sentences.mustHave[0]).toBe("Forced air");
    expect(sentences.niceToHave).toEqual(["Outbuilding", "Fenced yard", "Finished basement", "Appliances included"]);
    expect(sentences.moreRules).toEqual([
      "Price per sqft at least $150.50",
      "Price per sqft at most $400",
      "Beds at most 8",
      "Baths at most 5",
      "Garage at most 3 stalls",
      "Parking spaces at least 1.5",
      "Parking spaces at most 0",
      "Stories at least 1",
      "Stories at most 2",
      "Year built at least 1950",
      "Year built at most 2024",
      "Days on market at least 1",
      "Days on market at most 90",
      "HOA at most $0 a month",
      "Annual tax at most $4,500",
    ]);

    const blank = briefSentences(blankBrief);
    expect(Object.values(blank).every((list) => list.length === 0)).toBe(true);
  });
});
