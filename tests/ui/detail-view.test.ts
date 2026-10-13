import { describe, expect, it } from "vitest";
import { blankBrief, starterBrief, type BuyerBrief } from "../../lib/brief/model";
import { scoreBrief, type BriefHome } from "../../lib/brief/score";
import { detailCopy } from "../../lib/copy/detail";
import {
  cityLine,
  detailRealtorName,
  factRows,
  fitRows,
  extrasHits,
  pricePerSqftCents,
  relativeTime,
  shortDate,
  verdictRows,
} from "../../lib/homes/detail-view";

const dogwood: BriefHome = {
  propertyType: "single_family",
  status: "active",
  lotSqft: 91_476,
  sqft: 3180,
  beds: 4,
  baths: 3,
  priceCents: 51_500_000,
  hoaMonthlyCents: 0,
  yearBuilt: 1962,
  daysOnMarket: 12,
  taxAnnualCents: 188_700,
  parkingSpaces: null,
  garage: true,
  city: "Mooresville",
  state: "NC",
  zip: "28115",
  traits: { garageStalls: 2 },
};

// The mockup brief (docs/mockups/Detail.dc.html).
const mockupBrief: BuyerBrief = {
  ...blankBrief,
  maxPriceCents: 60_000_000,
  minBeds: 3,
  minBaths: 2,
  minSqft: 1700,
  minAcres: 1,
  minGarageStalls: 2,
  allowedPropertyTypes: ["single_family"],
};

describe("docs/specs/ui-overhaul.md", () => {
  describe("fit rows", () => {
    // The words and values are the mockup's. The order is the brief's own (lib/brief/score.ts).
    it("reads each rule as the mockup does, with the home's value", () => {
      const rows = fitRows(mockupBrief, scoreBrief(mockupBrief, dogwood), dogwood);
      expect(rows.map((row) => [row.sentence, row.value, row.result])).toEqual([
        ["Price up to $600,000", "$515,000", "pass"],
        ["3 or more beds", "4", "pass"],
        ["2 or more baths", "3", "pass"],
        ["1,700 sqft or more", "3,180", "pass"],
        ["Lot of 1 acre or more", "2.1 ac", "pass"],
        ["Single family", "Single family", "pass"],
        ["2-car garage or more", "2", "pass"],
      ]);
    });

    it("puts failed rules first, then unknown, then passed, and names the field to fill", () => {
      const home: BriefHome = { ...dogwood, lotSqft: 26_136, traits: {}, garage: null, beds: null };
      const rows = fitRows(mockupBrief, scoreBrief(mockupBrief, home), home);
      expect(rows.map((row) => row.result)).toEqual(["fail", "unknown", "unknown", "pass", "pass", "pass", "pass"]);
      expect(rows[0]).toMatchObject({ sentence: "Lot of 1 acre or more", value: "0.6 ac", field: "lotSqft" });
      expect(rows[1]).toMatchObject({ sentence: "3 or more beds", value: null, field: "beds" });
      expect(rows[2]).toMatchObject({ sentence: "2-car garage or more", value: null, field: "garageStalls" });
    });

    it("says the starter brief's home types as the one type left out", () => {
      const rows = fitRows(starterBrief, scoreBrief(starterBrief, dogwood), dogwood);
      expect(rows.find((row) => row.key === "allowedPropertyTypes")?.sentence).toBe("Not manufactured");
    });

    it("words the other rules", () => {
      const brief: BuyerBrief = {
        ...blankBrief,
        minPriceCents: 30_000_000,
        maxBeds: 5,
        maxBaths: 1,
        maxSqft: 3000,
        maxAcres: 5,
        allowedStatuses: ["active", "pending"],
        allowedCities: ["Mooresville", "Concord"],
        allowedStates: ["NC"],
        allowedZips: ["28115"],
        minYearBuilt: 1950,
        maxDaysOnMarket: 30,
        maxHoaMonthlyCents: 10_000,
        maxTaxAnnualCents: 300_000,
        maxPricePerSqftCents: 25_000,
        requireForcedAir: true,
        hoaNone: true,
        quietRoad: true,
        minStories: 1,
      };
      const rows = fitRows(brief, scoreBrief(brief, dogwood), dogwood);
      const read = Object.fromEntries(rows.map((row) => [row.key, [row.sentence, row.value]]));
      expect(read).toMatchObject({
        minPriceCents: ["Price $300,000 or more", "$515,000"],
        maxBeds: ["Up to 5 beds", "4"],
        maxBaths: ["Up to 1 bath", "3"],
        maxSqft: ["Up to 3,000 sqft", "3,180"],
        maxAcres: ["Lot up to 5 acres", "2.1 ac"],
        allowedStatuses: ["For sale or pending", "For sale"],
        allowedCities: ["In Mooresville or Concord", "Mooresville"],
        allowedStates: ["In NC", "NC"],
        allowedZips: ["ZIP 28115", "28115"],
        minYearBuilt: ["Built in 1950 or later", "1962"],
        maxDaysOnMarket: ["Up to 30 days on market", "12"],
        maxHoaMonthlyCents: ["HOA up to $100 a month", "None"],
        maxTaxAnnualCents: ["Tax up to $3,000 a year", "$1,887 a year"],
        maxPricePerSqftCents: ["Up to $250 per sqft", "$162"],
        requireForcedAir: ["Forced air", null],
        hoaNone: ["No HOA", "None"],
        quietRoad: ["On a quiet road", null],
        minStories: ["1 or more stories", null],
      });
      expect(rows.filter((row) => row.result === "fail").map((row) => row.key)).toEqual(["maxBaths", "maxSqft"]);
    });

    it("lists the extras the home has", () => {
      const brief: BuyerBrief = { ...mockupBrief, bonusOutbuilding: true, bonusFenced: true };
      const home: BriefHome = { ...dogwood, traits: { ...dogwood.traits, outbuilding: true } };
      const score = scoreBrief(brief, home);
      expect(extrasHits(score)).toEqual({ hits: ["Outbuilding"], total: 2 });
      expect(detailCopy.extras(["Outbuilding"], 2)).toBe("1 of 2 extras: Outbuilding.");
      expect(extrasHits(scoreBrief(mockupBrief, home))).toBeNull();
      // Extras never become fit rows: they don't rule a home in or out.
      expect(fitRows(brief, score, home).map((row) => row.key)).not.toContain("bonusOutbuilding");
    });
  });

  describe("facts", () => {
    it("formats the mockup's facts, with year built and price per sqft on phone only", () => {
      const rows = factRows(
        {
          priceCents: 51_500_000,
          sqft: 3180,
          lotSqft: 91_476,
          hoaMonthlyCents: 0,
          taxAnnualCents: 188_700,
          yearBuilt: 1962,
          daysOnMarket: 12,
          propertyType: "single_family",
          parkingSpaces: null,
          garage: true,
          summary: null,
        },
        { garageStalls: 2 },
      );
      expect(rows.map((row) => [row.label, row.value, row.phoneOnly ?? false])).toEqual([
        ["Year built", "1962", true],
        ["Home type", "Single family", false],
        ["HOA", "None", false],
        ["Property tax", "$1,887 a year", false],
        ["Garage", "2 stalls", false],
        ["Days on market", "12", false],
        ["Price per sqft", "$162", true],
        ["Lot", "91,476 sqft", false],
      ]);
    });

    it("leaves out empty facts and adds the traits and summary someone entered", () => {
      const rows = factRows(
        {
          priceCents: null,
          sqft: null,
          lotSqft: null,
          hoaMonthlyCents: 12_000,
          taxAnnualCents: null,
          yearBuilt: null,
          daysOnMarket: null,
          propertyType: null,
          parkingSpaces: 1,
          garage: false,
          summary: "  Quiet block  ",
        },
        { hvac: "forced_air", stories: 2, fenced: true, road: "quiet", garageStalls: 1 },
      );
      expect(rows.map((row) => [row.label, row.value])).toEqual([
        ["HOA", "$120 a month"],
        ["Garage", "1 stall"],
        ["Parking", "1 space"],
        ["Stories", "2"],
        ["Heating", "Forced air"],
        ["Road", "Quiet"],
        ["Fenced yard", "Yes"],
        ["Summary", "Quiet block"],
      ]);
      expect(rows.at(-1)?.wide).toBe(true);
      expect(
        factRows(
          {
            priceCents: null,
            sqft: null,
            lotSqft: null,
            hoaMonthlyCents: null,
            taxAnnualCents: null,
            yearBuilt: null,
            daysOnMarket: null,
            propertyType: null,
            parkingSpaces: null,
            garage: false,
            summary: "   ",
          },
          {},
        ).map((row) => [row.label, row.value]),
      ).toEqual([["Garage", "None"]]);
    });

    it("works out price per sqft in whole dollars", () => {
      expect(pricePerSqftCents(51_500_000, 3180)).toBe(16_200);
      expect(pricePerSqftCents(51_500_000, null)).toBeNull();
      expect(pricePerSqftCents(null, 3180)).toBeNull();
      expect(pricePerSqftCents(51_500_000, 0)).toBeNull();
    });
  });

  describe("header lines", () => {
    it("joins the city line and leaves out what is missing", () => {
      expect(cityLine({ city: "Mooresville", state: "NC", zip: "28115" })).toBe("Mooresville, NC 28115");
      expect(cityLine({ city: "Mooresville", state: null, zip: null })).toBe("Mooresville");
      expect(cityLine({ city: null, state: "NC", zip: "28115" })).toBe("NC 28115");
      expect(cityLine({ city: " ", state: null, zip: null })).toBeNull();
    });

    it("dates in New York time, with the year only when it isn't this year", () => {
      const now = new Date("2026-10-13T16:00:00Z");
      expect(shortDate("2026-10-11T15:00:00Z", now)).toBe("Oct 11");
      // 2am UTC on Oct 12 is still Oct 11 in New York.
      expect(shortDate("2026-10-12T02:00:00Z", now)).toBe("Oct 11");
      expect(shortDate("2025-12-30T15:00:00Z", now)).toBe("Dec 30, 2025");
      expect(detailCopy.addedBy("Pat", "Oct 11", false)).toBe("Added by Pat on Oct 11");
    });

    it("says how long ago a message was posted", () => {
      const now = new Date("2026-10-13T16:00:00Z");
      expect(relativeTime("2026-10-13T15:59:40Z", now)).toBe("just now");
      expect(relativeTime("2026-10-13T15:35:00Z", now)).toBe("25m ago");
      expect(relativeTime("2026-10-13T14:00:00Z", now)).toBe("2h ago");
      expect(relativeTime("2026-10-12T14:00:00Z", now)).toBe("yesterday");
      expect(relativeTime("2026-10-09T14:00:00Z", now)).toBe("Oct 9");
    });

    it("names the realtor by first name, or 'your realtor'", () => {
      expect(detailRealtorName([{ name: "Rae Lin", role: "realtor" }])).toBe("Rae");
      expect(detailRealtorName([{ name: "Bea", role: "buyer" }])).toBe("your realtor");
      expect(detailRealtorName([{ name: "  ", role: "realtor" }])).toBe("your realtor");
      expect(
        detailRealtorName([
          { name: "Zed", role: "realtor" },
          { name: "Amy Fox", role: "realtor" },
        ]),
      ).toBe("Amy");
      expect(detailCopy.notesHelper("your realtor")).toBe("Only your household sees these. Your realtor doesn't.");
    });
  });

  describe("household verdict", () => {
    const members = [
      { userId: "r", name: "Rae", role: "realtor" as const },
      { userId: "g", name: "Gran", role: "family" as const },
      { userId: "b", name: "Bea", role: "buyer" as const },
      { userId: "p", name: "Pat", role: "partner" as const },
    ];

    it("lists every member in role order, marks the viewer, and keeps who hasn't voted", () => {
      const rows = verdictRows({
        members,
        viewerId: "b",
        votes: [
          { userId: "r", displayName: "Rae", role: "realtor", formerMember: false, vote: "maybe", note: "Ask about the well." },
          { userId: "b", displayName: "Bea", role: "buyer", formerMember: false, vote: "yes", note: null },
        ],
      });
      expect(rows.map((row) => [row.name, row.you, row.role, row.vote, row.note])).toEqual([
        ["Bea", true, "buyer", "yes", null],
        ["Pat", false, "partner", null, null],
        ["Gran", false, "family", null, null],
        ["Rae", false, "realtor", "maybe", "Ask about the well."],
      ]);
    });

    it("keeps a former member's vote, with the role it was cast in", () => {
      const rows = verdictRows({
        members: members.filter((member) => member.userId !== "p"),
        viewerId: "r",
        votes: [{ userId: "p", displayName: "Pat", role: "partner", formerMember: true, vote: "no", note: "Too far." }],
      });
      expect(rows.at(-1)).toMatchObject({ name: "Pat", formerMember: true, role: "partner", vote: "no" });
      expect(rows.find((row) => row.userId === "r")?.you).toBe(true);
    });
  });
});
