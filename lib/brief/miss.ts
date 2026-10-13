import { propertyPhrase, statusPhrase } from "../criteria/format";
import { formatMoney } from "../money";
import { acrePhrase } from "./format";
import type { BuyerBrief } from "./model";
import type { BriefHome, BriefRule } from "./score";

function counted(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function notInBrief(value: string | null | undefined) {
  const text = value?.trim();
  return text ? `${text} isn't in the brief` : null;
}

// A failed rule as a short sentence about the home, for a ruled-out card: "Lot is under 1 acre".
// A rule with no sentence of its own falls back to the rule's label.
export function missSentence(brief: BuyerBrief, rule: BriefRule, home: BriefHome): string {
  const sentence = (() => {
    switch (rule.key) {
      case "minPriceCents":
        return brief.minPriceCents == null ? null : `Price is under ${formatMoney(brief.minPriceCents)}`;
      case "maxPriceCents":
        return brief.maxPriceCents == null ? null : `Price is over ${formatMoney(brief.maxPriceCents)}`;
      case "minPricePerSqftCents":
        return brief.minPricePerSqftCents == null
          ? null
          : `Price per sqft is under ${formatMoney(brief.minPricePerSqftCents)}`;
      case "maxPricePerSqftCents":
        return brief.maxPricePerSqftCents == null
          ? null
          : `Price per sqft is over ${formatMoney(brief.maxPricePerSqftCents)}`;
      case "minBeds":
        return brief.minBeds == null ? null : `Fewer than ${counted(brief.minBeds, "bed", "beds")}`;
      case "maxBeds":
        return brief.maxBeds == null ? null : `More than ${counted(brief.maxBeds, "bed", "beds")}`;
      case "minBaths":
        return brief.minBaths == null ? null : `Fewer than ${counted(brief.minBaths, "bath", "baths")}`;
      case "maxBaths":
        return brief.maxBaths == null ? null : `More than ${counted(brief.maxBaths, "bath", "baths")}`;
      case "minSqft":
        return brief.minSqft == null ? null : `Living area is under ${brief.minSqft.toLocaleString("en-US")} sqft`;
      case "maxSqft":
        return brief.maxSqft == null ? null : `Living area is over ${brief.maxSqft.toLocaleString("en-US")} sqft`;
      case "minAcres":
        return brief.minAcres == null ? null : `Lot is under ${acrePhrase(brief.minAcres)}`;
      case "maxAcres":
        return brief.maxAcres == null ? null : `Lot is over ${acrePhrase(brief.maxAcres)}`;
      case "allowedPropertyTypes":
        return home.propertyType ? notInBrief(propertyPhrase(home.propertyType)) : null;
      case "allowedStatuses":
        return home.status ? notInBrief(statusPhrase(home.status)) : null;
      case "allowedCities":
        return notInBrief(home.city);
      case "allowedStates":
        return notInBrief(home.state?.toUpperCase());
      case "allowedZips":
        return home.zip ? notInBrief(`ZIP ${home.zip}`) : null;
      case "minYearBuilt":
        return brief.minYearBuilt == null ? null : `Built before ${brief.minYearBuilt}`;
      case "maxYearBuilt":
        return brief.maxYearBuilt == null ? null : `Built after ${brief.maxYearBuilt}`;
      case "minDaysOnMarket":
        return brief.minDaysOnMarket == null
          ? null
          : `Fewer than ${counted(brief.minDaysOnMarket, "day", "days")} on market`;
      case "maxDaysOnMarket":
        return brief.maxDaysOnMarket == null
          ? null
          : `More than ${counted(brief.maxDaysOnMarket, "day", "days")} on market`;
      case "maxHoaMonthlyCents":
        return brief.maxHoaMonthlyCents == null ? null : `HOA is over ${formatMoney(brief.maxHoaMonthlyCents)} a month`;
      case "maxTaxAnnualCents":
        return brief.maxTaxAnnualCents == null ? null : `Annual tax is over ${formatMoney(brief.maxTaxAnnualCents)}`;
      case "requireForcedAir":
        return "No forced air";
      case "foundationCrawlOrBasement":
        return "No crawl space or basement";
      case "minGarageStalls":
        return brief.minGarageStalls == null
          ? null
          : `Fewer than ${counted(brief.minGarageStalls, "garage stall", "garage stalls")}`;
      case "maxGarageStalls":
        return brief.maxGarageStalls == null
          ? null
          : `More than ${counted(brief.maxGarageStalls, "garage stall", "garage stalls")}`;
      case "minParkingSpaces":
        return brief.minParkingSpaces == null
          ? null
          : `Fewer than ${counted(brief.minParkingSpaces, "parking space", "parking spaces")}`;
      case "maxParkingSpaces":
        return brief.maxParkingSpaces == null
          ? null
          : `More than ${counted(brief.maxParkingSpaces, "parking space", "parking spaces")}`;
      case "minStories":
        return brief.minStories == null ? null : `Fewer than ${counted(brief.minStories, "story", "stories")}`;
      case "maxStories":
        return brief.maxStories == null ? null : `More than ${counted(brief.maxStories, "story", "stories")}`;
      case "neighborsNoneOrMinimal":
        return "Has neighbors close by";
      case "hoaNone":
        return "Has an HOA";
      case "noSubdivision":
        return "In a subdivision";
      case "outsideCity":
        return "Inside city limits";
      case "carpetNoneOrMinimal":
        return "Has a lot of carpet";
      case "quietRoad":
        return "Not on a quiet road";
      default:
        return null;
    }
  })();
  return sentence ?? rule.label;
}
