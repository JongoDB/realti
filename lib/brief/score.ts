import { formatMoney } from "../money";
import { describeBrief } from "./format";
import { acreSqft, stateCodes, type BuyerBrief, type StateCode, type TraitFacts } from "./model";
import { cityKey } from "./parse";

export type Pile = "worth" | "check" | "ruled" | "unscored";

export function pileName(pile: Pile | null) {
  if (pile === "worth") return "Worth a look";
  if (pile === "check") return "Check these";
  if (pile === "ruled") return "Ruled out";
  return null;
}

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

// How a home sits against the brief's required rules, for the fit meter. Extras are left out.
export type Fit = { pass: number; fail: number; unknown: number; total: number };

export function briefFit(score: BriefScore): Fit | null {
  const required = score.rules.filter((rule) => rule.kind === "required");
  if (required.length === 0) return null;
  const count = (result: BriefRule["result"]) => required.filter((rule) => rule.result === result).length;
  return { pass: count("pass"), fail: count("fail"), unknown: count("unknown"), total: required.length };
}

export type BriefHome = {
  propertyType: string | null;
  status: string | null;
  lotSqft: number | null;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
  priceCents: number | null;
  hoaMonthlyCents: number | null;
  yearBuilt?: number | null;
  daysOnMarket?: number | null;
  taxAnnualCents?: number | null;
  parkingSpaces?: number | null;
  garage?: boolean | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  traits: TraitFacts;
};

function withinPerSqft(priceCents: number, sqft: number, maxCents: number) {
  if (sqft <= 0) return false;
  const limit = Math.floor(Number.MAX_SAFE_INTEGER / sqft);
  if (maxCents > limit) return true;
  return priceCents <= maxCents * sqft;
}

function atLeastPerSqft(priceCents: number, sqft: number, minCents: number) {
  if (sqft <= 0) return false;
  const limit = Math.floor(Number.MAX_SAFE_INTEGER / sqft);
  if (minCents > limit) return false;
  return priceCents >= minCents * sqft;
}

function knownNumber(actual: number | null | undefined, ok: boolean): "pass" | "fail" | "unknown" {
  if (actual == null) return "unknown";
  return ok ? "pass" : "fail";
}

function stallCount(home: BriefHome): number | null {
  if (home.traits.garageStalls != null) return home.traits.garageStalls;
  if (home.parkingSpaces != null) return home.parkingSpaces;
  if (home.garage === false) return 0;
  return null;
}

function monthlyHoa(home: BriefHome): number | null {
  if (home.hoaMonthlyCents != null) return home.hoaMonthlyCents;
  if (home.traits.hoa === "none") return 0;
  return null;
}

export function scoreBrief(brief: BuyerBrief, home: BriefHome): BriefScore {
  const labels = describeBrief(brief);
  const rules: BriefRule[] = [];
  const traits = home.traits;

  function required(key: string, label: string, result: "pass" | "fail" | "unknown") {
    rules.push({ key, label, kind: "required", result });
  }

  if (brief.minPriceCents != null) {
    required(
      "minPriceCents",
      `Price at least ${formatMoney(brief.minPriceCents)}`,
      knownNumber(home.priceCents, (home.priceCents ?? 0) >= brief.minPriceCents),
    );
  }
  if (brief.maxPriceCents != null) {
    required(
      "maxPriceCents",
      `Price at most ${formatMoney(brief.maxPriceCents)}`,
      knownNumber(home.priceCents, (home.priceCents ?? 0) <= brief.maxPriceCents),
    );
  }
  if (brief.minPricePerSqftCents != null || brief.maxPricePerSqftCents != null) {
    const perSqft =
      home.priceCents != null && home.sqft != null && home.sqft > 0 ? home.priceCents / home.sqft : null;
    if (brief.minPricePerSqftCents != null) {
      required(
        "minPricePerSqftCents",
        `Price per sqft at least ${formatMoney(brief.minPricePerSqftCents)}`,
        knownNumber(perSqft, atLeastPerSqft(home.priceCents ?? 0, home.sqft ?? 0, brief.minPricePerSqftCents)),
      );
    }
    if (brief.maxPricePerSqftCents != null) {
      required(
        "maxPricePerSqftCents",
        `Price per sqft at most ${formatMoney(brief.maxPricePerSqftCents)}`,
        knownNumber(perSqft, withinPerSqft(home.priceCents ?? 0, home.sqft ?? 0, brief.maxPricePerSqftCents)),
      );
    }
  }
  if (brief.minBeds != null) {
    required("minBeds", `Beds at least ${brief.minBeds}`, knownNumber(home.beds, (home.beds ?? 0) >= brief.minBeds));
  }
  if (brief.maxBeds != null) {
    required("maxBeds", `Beds at most ${brief.maxBeds}`, knownNumber(home.beds, (home.beds ?? 0) <= brief.maxBeds));
  }
  if (brief.minBaths != null) {
    required(
      "minBaths",
      `Baths at least ${brief.minBaths}`,
      knownNumber(home.baths, (home.baths ?? 0) >= brief.minBaths),
    );
  }
  if (brief.maxBaths != null) {
    required("maxBaths", `Baths at most ${brief.maxBaths}`, knownNumber(home.baths, (home.baths ?? 0) <= brief.maxBaths));
  }
  if (brief.minSqft != null) {
    required(
      "minSqft",
      labels.required.find((item) => item.startsWith("Living area at least")) ?? "Living area",
      knownNumber(home.sqft, (home.sqft ?? 0) >= brief.minSqft),
    );
  }
  if (brief.maxSqft != null) {
    required(
      "maxSqft",
      labels.required.find((item) => item.startsWith("Living area at most")) ?? "Living area",
      knownNumber(home.sqft, (home.sqft ?? 0) <= brief.maxSqft),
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
  if (brief.maxAcres != null) {
    const cap = Math.round(brief.maxAcres * acreSqft);
    required(
      "maxAcres",
      labels.required.find((item) => item.startsWith("Lot at most ")) ?? "Lot",
      knownNumber(home.lotSqft, (home.lotSqft ?? 0) <= cap),
    );
  }
  if (brief.allowedPropertyTypes?.length) {
    const allowed = brief.allowedPropertyTypes;
    required(
      "allowedPropertyTypes",
      labels.homeType ?? "Home type",
      home.propertyType == null ? "unknown" : allowed.includes(home.propertyType as (typeof allowed)[number]) ? "pass" : "fail",
    );
  }
  if (brief.allowedStatuses?.length) {
    const allowed = brief.allowedStatuses;
    required(
      "allowedStatuses",
      labels.status ?? "Listing status",
      home.status == null ? "unknown" : allowed.includes(home.status as (typeof allowed)[number]) ? "pass" : "fail",
    );
  }
  if (brief.allowedCities?.length) {
    const wanted = new Set(brief.allowedCities.map((city) => cityKey(city)));
    const city = home.city?.trim() ? cityKey(home.city) : null;
    required(
      "allowedCities",
      labels.place.find((item) => item.startsWith("City is ")) ?? "City",
      city == null ? "unknown" : wanted.has(city) ? "pass" : "fail",
    );
  }
  if (brief.allowedStates?.length) {
    const state = home.state?.trim().toUpperCase() ?? "";
    const known = stateCodes.includes(state as StateCode);
    required(
      "allowedStates",
      labels.place.find((item) => item.startsWith("State is ")) ?? "State",
      known ? (brief.allowedStates.includes(state as StateCode) ? "pass" : "fail") : "unknown",
    );
  }
  if (brief.allowedZips?.length) {
    const zip = home.zip?.match(/^(\d{5})(?:-\d{4})?$/)?.[1] ?? null;
    required(
      "allowedZips",
      labels.place.find((item) => item.startsWith("ZIP is ")) ?? "ZIP",
      zip == null ? "unknown" : brief.allowedZips.includes(zip) ? "pass" : "fail",
    );
  }
  if (brief.minYearBuilt != null) {
    required(
      "minYearBuilt",
      `Year built at least ${brief.minYearBuilt}`,
      knownNumber(home.yearBuilt, (home.yearBuilt ?? 0) >= brief.minYearBuilt),
    );
  }
  if (brief.maxYearBuilt != null) {
    required(
      "maxYearBuilt",
      `Year built at most ${brief.maxYearBuilt}`,
      knownNumber(home.yearBuilt, (home.yearBuilt ?? 0) <= brief.maxYearBuilt),
    );
  }
  if (brief.minDaysOnMarket != null) {
    required(
      "minDaysOnMarket",
      `Days on market at least ${brief.minDaysOnMarket}`,
      knownNumber(home.daysOnMarket, (home.daysOnMarket ?? 0) >= brief.minDaysOnMarket),
    );
  }
  if (brief.maxDaysOnMarket != null) {
    required(
      "maxDaysOnMarket",
      `Days on market at most ${brief.maxDaysOnMarket}`,
      knownNumber(home.daysOnMarket, (home.daysOnMarket ?? 0) <= brief.maxDaysOnMarket),
    );
  }
  if (brief.maxHoaMonthlyCents != null) {
    const fee = monthlyHoa(home);
    required(
      "maxHoaMonthlyCents",
      `HOA at most ${formatMoney(brief.maxHoaMonthlyCents)} a month`,
      knownNumber(fee, (fee ?? 0) <= brief.maxHoaMonthlyCents),
    );
  }
  if (brief.maxTaxAnnualCents != null) {
    required(
      "maxTaxAnnualCents",
      `Annual tax at most ${formatMoney(brief.maxTaxAnnualCents)}`,
      knownNumber(home.taxAnnualCents, (home.taxAnnualCents ?? 0) <= brief.maxTaxAnnualCents),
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
    const stalls = stallCount(home);
    required(
      "minGarageStalls",
      `Garage at least ${brief.minGarageStalls} stalls`,
      knownNumber(stalls, (stalls ?? 0) >= brief.minGarageStalls),
    );
  }
  if (brief.maxGarageStalls != null) {
    const stalls = stallCount(home);
    required(
      "maxGarageStalls",
      `Garage at most ${brief.maxGarageStalls} stalls`,
      knownNumber(stalls, (stalls ?? 0) <= brief.maxGarageStalls),
    );
  }
  if (brief.minParkingSpaces != null) {
    required(
      "minParkingSpaces",
      `Parking spaces at least ${brief.minParkingSpaces}`,
      knownNumber(home.parkingSpaces, (home.parkingSpaces ?? 0) >= brief.minParkingSpaces),
    );
  }
  if (brief.maxParkingSpaces != null) {
    required(
      "maxParkingSpaces",
      `Parking spaces at most ${brief.maxParkingSpaces}`,
      knownNumber(home.parkingSpaces, (home.parkingSpaces ?? 0) <= brief.maxParkingSpaces),
    );
  }
  if (brief.minStories != null) {
    required(
      "minStories",
      `Stories at least ${brief.minStories}`,
      knownNumber(traits.stories, (traits.stories ?? 0) >= brief.minStories),
    );
  }
  if (brief.maxStories != null) {
    required(
      "maxStories",
      `Stories at most ${brief.maxStories}`,
      knownNumber(traits.stories, (traits.stories ?? 0) <= brief.maxStories),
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
