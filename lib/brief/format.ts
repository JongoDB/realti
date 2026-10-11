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

function acrePhrase(acres: number) {
  const text = acresText(acres);
  return text === "1" ? "1 acre" : `${text} acres`;
}

export function describeBrief(brief: BuyerBrief) {
  const required: string[] = [];
  const bonus: string[] = [];
  if (brief.excludeManufactured) required.push("Not a manufactured home");
  if (brief.minAcres != null) required.push(`Lot at least ${acrePhrase(brief.minAcres)}`);
  if (brief.minSqft != null) required.push(`Living area at least ${brief.minSqft.toLocaleString("en-US")} sqft`);
  if (brief.minBeds != null) required.push(`Beds at least ${brief.minBeds}`);
  if (brief.minBaths != null) required.push(`Baths at least ${brief.minBaths}`);
  if (brief.requireForcedAir) required.push("Forced air");
  if (brief.foundationCrawlOrBasement) required.push("Crawl space or basement");
  if (brief.minGarageStalls != null) required.push(`Garage at least ${brief.minGarageStalls} stalls`);
  if (brief.neighborsNoneOrMinimal) required.push("Neighbors none or minimal");
  if (brief.hoaNone) required.push("No HOA");
  if (brief.noSubdivision) required.push("No subdivision");
  if (brief.outsideCity) required.push("Outside city limits");
  if (brief.carpetNoneOrMinimal) required.push("Carpet none or minimal");
  if (brief.quietRoad) required.push("Quiet road");
  if (brief.maxPriceCents != null) required.push(`Price at most ${formatMoney(brief.maxPriceCents)}`);
  if (brief.bonusOutbuilding) bonus.push("Outbuilding");
  if (brief.bonusFenced) bonus.push("Fenced yard");
  if (brief.bonusFinishedBasement) bonus.push("Finished basement");
  if (brief.bonusAppliances) bonus.push("Appliances included");
  return { required, bonus };
}
