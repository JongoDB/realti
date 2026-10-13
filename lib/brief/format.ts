import { propertyPhrase, statusPhrase } from "../criteria/format";
import { formatMoney } from "../money";
import { acreSqft, type BuyerBrief } from "./model";

export function acresNumber(lotSqft: number) {
  return Math.round((lotSqft / acreSqft) * 100) / 100;
}

export function acresText(acres: number) {
  const rounded = Math.round(acres * 100) / 100;
  return rounded.toFixed(2).replace(/\.?0+$/, "");
}

export function formatAcres(lotSqft: number) {
  return `Acres ${acresText(acresNumber(lotSqft))}`;
}

export function acrePhrase(acres: number) {
  const text = acresText(acres);
  return text === "1" ? "1 acre" : `${text} acres`;
}

function join(words: string[]) {
  if (words.length <= 1) return words[0] ?? "";
  if (words.length === 2) return `${words[0]} or ${words[1]}`;
  return `${words.slice(0, -1).join(", ")}, or ${words[words.length - 1]}`;
}

export function describeBrief(brief: BuyerBrief) {
  const size: string[] = [];
  const traits: string[] = [];
  const bonus: string[] = [];
  if (brief.minPriceCents != null) size.push(`Price at least ${formatMoney(brief.minPriceCents)}`);
  if (brief.maxPriceCents != null) size.push(`Price at most ${formatMoney(brief.maxPriceCents)}`);
  if (brief.minPricePerSqftCents != null) size.push(`Price per sqft at least ${formatMoney(brief.minPricePerSqftCents)}`);
  if (brief.maxPricePerSqftCents != null) size.push(`Price per sqft at most ${formatMoney(brief.maxPricePerSqftCents)}`);
  if (brief.minBeds != null) size.push(`Beds at least ${brief.minBeds}`);
  if (brief.maxBeds != null) size.push(`Beds at most ${brief.maxBeds}`);
  if (brief.minBaths != null) size.push(`Baths at least ${brief.minBaths}`);
  if (brief.maxBaths != null) size.push(`Baths at most ${brief.maxBaths}`);
  if (brief.minSqft != null) size.push(`Living area at least ${brief.minSqft.toLocaleString("en-US")} sqft`);
  if (brief.maxSqft != null) size.push(`Living area at most ${brief.maxSqft.toLocaleString("en-US")} sqft`);
  if (brief.minAcres != null) size.push(`Lot at least ${acrePhrase(brief.minAcres)}`);
  if (brief.maxAcres != null) size.push(`Lot at most ${acrePhrase(brief.maxAcres)}`);
  if (brief.minGarageStalls != null) size.push(`Garage at least ${brief.minGarageStalls} stalls`);
  if (brief.maxGarageStalls != null) size.push(`Garage at most ${brief.maxGarageStalls} stalls`);
  if (brief.minParkingSpaces != null) size.push(`Parking spaces at least ${brief.minParkingSpaces}`);
  if (brief.maxParkingSpaces != null) size.push(`Parking spaces at most ${brief.maxParkingSpaces}`);
  if (brief.minStories != null) size.push(`Stories at least ${brief.minStories}`);
  if (brief.maxStories != null) size.push(`Stories at most ${brief.maxStories}`);
  const listing: string[] = [];
  if (brief.minYearBuilt != null) listing.push(`Year built at least ${brief.minYearBuilt}`);
  if (brief.maxYearBuilt != null) listing.push(`Year built at most ${brief.maxYearBuilt}`);
  if (brief.minDaysOnMarket != null) listing.push(`Days on market at least ${brief.minDaysOnMarket}`);
  if (brief.maxDaysOnMarket != null) listing.push(`Days on market at most ${brief.maxDaysOnMarket}`);
  if (brief.maxHoaMonthlyCents != null) listing.push(`HOA at most ${formatMoney(brief.maxHoaMonthlyCents)} a month`);
  if (brief.maxTaxAnnualCents != null) listing.push(`Annual tax at most ${formatMoney(brief.maxTaxAnnualCents)}`);
  const homeType = brief.allowedPropertyTypes?.length
    ? `Home type is ${join(brief.allowedPropertyTypes.map((value) => propertyPhrase(value)))}`
    : null;
  const status = brief.allowedStatuses?.length
    ? `Listing status is ${join(brief.allowedStatuses.map((value) => statusPhrase(value)))}`
    : null;
  const place: string[] = [];
  if (brief.allowedCities?.length) place.push(`City is ${join(brief.allowedCities)}`);
  if (brief.allowedStates?.length) place.push(`State is ${join(brief.allowedStates)}`);
  if (brief.allowedZips?.length) place.push(`ZIP is ${join(brief.allowedZips)}`);
  if (brief.requireForcedAir) traits.push("Forced air");
  if (brief.foundationCrawlOrBasement) traits.push("Crawl space or basement");
  if (brief.neighborsNoneOrMinimal) traits.push("Neighbors none or minimal");
  if (brief.hoaNone) traits.push("No HOA");
  if (brief.noSubdivision) traits.push("No subdivision");
  if (brief.outsideCity) traits.push("Outside city limits");
  if (brief.carpetNoneOrMinimal) traits.push("Carpet none or minimal");
  if (brief.quietRoad) traits.push("Quiet road");
  if (brief.bonusOutbuilding) bonus.push("Outbuilding");
  if (brief.bonusFenced) bonus.push("Fenced yard");
  if (brief.bonusFinishedBasement) bonus.push("Finished basement");
  if (brief.bonusAppliances) bonus.push("Appliances included");
  const required = [
    ...size,
    ...(homeType ? [homeType] : []),
    ...(status ? [status] : []),
    ...place,
    ...listing,
    ...traits,
  ];
  return { size, homeType, status, place, listing, traits, bonus, required };
}
