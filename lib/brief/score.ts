import { formatMoney } from "../money";
import { describeBrief } from "./format";
import { acreSqft, type BuyerBrief, type TraitFacts } from "./model";

export type Pile = "worth" | "check" | "ruled" | "unscored";

export type BriefRule = {
  key: string;
  label: string;
  kind: "required" | "bonus";
  result: "pass" | "fail" | "unknown" | "miss";
};

export type BriefScore = {
  pile: Pile;
  fitLabel: string | null;
  bonusLabel: string | null;
  firstFailLabel: string | null;
  rules: BriefRule[];
};

export type BriefHome = {
  propertyType: string | null;
  lotSqft: number | null;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  priceCents: number | null;
  hoaMonthlyCents: number | null;
  traits: TraitFacts;
};

function knownNumber(actual: number | null | undefined, ok: boolean): "pass" | "fail" | "unknown" {
  if (actual == null) return "unknown";
  return ok ? "pass" : "fail";
}

export function scoreBrief(brief: BuyerBrief, home: BriefHome): BriefScore {
  const labels = describeBrief(brief);
  const rules: BriefRule[] = [];
  const traits = home.traits;

  function required(key: string, label: string, result: "pass" | "fail" | "unknown") {
    rules.push({ key, label, kind: "required", result });
  }

  if (brief.excludeManufactured) {
    required(
      "excludeManufactured",
      "Not a manufactured home",
      home.propertyType == null ? "unknown" : home.propertyType === "manufactured" ? "fail" : "pass",
    );
  }
  if (brief.minAcres != null) {
    const need = Math.round(brief.minAcres * acreSqft);
    required(
      "minAcres",
      labels.required.find((item) => item.startsWith("Lot at least ")) ?? "Lot",
      knownNumber(home.lotSqft, (home.lotSqft ?? 0) >= need),
    );
  }
  if (brief.minSqft != null) {
    required(
      "minSqft",
      labels.required.find((item) => item.startsWith("Living area")) ?? "Living area",
      knownNumber(home.sqft, (home.sqft ?? 0) >= brief.minSqft),
    );
  }
  if (brief.minBeds != null) {
    required("minBeds", `Beds at least ${brief.minBeds}`, knownNumber(home.beds, (home.beds ?? 0) >= brief.minBeds));
  }
  if (brief.minBaths != null) {
    required(
      "minBaths",
      `Baths at least ${brief.minBaths}`,
      knownNumber(home.baths, (home.baths ?? 0) >= brief.minBaths),
    );
  }
  if (brief.requireForcedAir) {
    required(
      "requireForcedAir",
      "Forced air",
      traits.hvac == null ? "unknown" : traits.hvac === "forced_air" ? "pass" : "fail",
    );
  }
  if (brief.foundationCrawlOrBasement) {
    const foundation = traits.foundation;
    required(
      "foundationCrawlOrBasement",
      "Crawl space or basement",
      foundation == null ? "unknown" : foundation === "crawl" || foundation === "basement" ? "pass" : "fail",
    );
  }
  if (brief.minGarageStalls != null) {
    required(
      "minGarageStalls",
      `Garage at least ${brief.minGarageStalls} stalls`,
      knownNumber(traits.garageStalls, (traits.garageStalls ?? 0) >= brief.minGarageStalls),
    );
  }
  if (brief.neighborsNoneOrMinimal) {
    const neighbors = traits.neighbors;
    required(
      "neighborsNoneOrMinimal",
      "Neighbors none or minimal",
      neighbors == null ? "unknown" : neighbors === "none" || neighbors === "minimal" ? "pass" : "fail",
    );
  }
  if (brief.hoaNone) {
    let result: "pass" | "fail" | "unknown" = "unknown";
    if (traits.hoa === "none") result = "pass";
    else if (traits.hoa === "yes") result = "fail";
    else if (home.hoaMonthlyCents === 0) result = "pass";
    else if (home.hoaMonthlyCents != null && home.hoaMonthlyCents > 0) result = "fail";
    required("hoaNone", "No HOA", result);
  }
  if (brief.noSubdivision) {
    required(
      "noSubdivision",
      "No subdivision",
      traits.subdivision == null ? "unknown" : traits.subdivision ? "fail" : "pass",
    );
  }
  if (brief.outsideCity) {
    required(
      "outsideCity",
      "Outside city limits",
      traits.jurisdiction == null ? "unknown" : traits.jurisdiction === "outside_city" ? "pass" : "fail",
    );
  }
  if (brief.carpetNoneOrMinimal) {
    const carpet = traits.carpet;
    required(
      "carpetNoneOrMinimal",
      "Carpet none or minimal",
      carpet == null ? "unknown" : carpet === "none" || carpet === "minimal" ? "pass" : "fail",
    );
  }
  if (brief.quietRoad) {
    required(
      "quietRoad",
      "Quiet road",
      traits.road == null ? "unknown" : traits.road === "quiet" ? "pass" : "fail",
    );
  }
  if (brief.maxPriceCents != null) {
    required(
      "maxPriceCents",
      `Price at most ${formatMoney(brief.maxPriceCents)}`,
      knownNumber(home.priceCents, (home.priceCents ?? 0) <= brief.maxPriceCents),
    );
  }

  const bonusSpecs: { key: string; label: string; hit: boolean | null | undefined }[] = [];
  if (brief.bonusOutbuilding) bonusSpecs.push({ key: "bonusOutbuilding", label: "Outbuilding", hit: traits.outbuilding });
  if (brief.bonusFenced) bonusSpecs.push({ key: "bonusFenced", label: "Fenced yard", hit: traits.fenced });
  if (brief.bonusFinishedBasement) {
    bonusSpecs.push({ key: "bonusFinishedBasement", label: "Finished basement", hit: traits.finishedBasement });
  }
  if (brief.bonusAppliances) {
    bonusSpecs.push({ key: "bonusAppliances", label: "Appliances included", hit: traits.appliances });
  }
  let bonusHits = 0;
  for (const bonus of bonusSpecs) {
    const hit = bonus.hit === true;
    if (hit) bonusHits += 1;
    rules.push({ key: bonus.key, label: bonus.label, kind: "bonus", result: hit ? "pass" : "miss" });
  }

  const requiredRules = rules.filter((rule) => rule.kind === "required");
  const passes = requiredRules.filter((rule) => rule.result === "pass").length;
  const firstFail = requiredRules.find((rule) => rule.result === "fail") ?? null;
  const unknown = requiredRules.some((rule) => rule.result === "unknown");
  const pile: Pile =
    requiredRules.length === 0 ? "unscored" : firstFail ? "ruled" : unknown ? "check" : "worth";
  return {
    pile,
    fitLabel: requiredRules.length === 0 ? null : `${passes} of ${requiredRules.length}`,
    bonusLabel: bonusSpecs.length === 0 ? null : `${bonusHits} of ${bonusSpecs.length} extras`,
    firstFailLabel: firstFail?.label ?? null,
    rules,
  };
}
