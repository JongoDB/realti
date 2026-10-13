export const acreSqft = 43560;

export const hvacValues = ["forced_air", "other"] as const;
export const foundationValues = ["crawl", "basement", "slab", "other"] as const;
export const neighborValues = ["none", "minimal", "typical", "close"] as const;
export const hoaValues = ["none", "yes"] as const;
export const jurisdictionValues = ["outside_city", "inside_city"] as const;
export const carpetValues = ["none", "minimal", "extensive"] as const;
export const roadValues = ["quiet", "moderate", "highway"] as const;

export type Hvac = (typeof hvacValues)[number];
export type Foundation = (typeof foundationValues)[number];
export type Neighbors = (typeof neighborValues)[number];
export type HoaPresence = (typeof hoaValues)[number];
export type Jurisdiction = (typeof jurisdictionValues)[number];
export type Carpet = (typeof carpetValues)[number];
export type Road = (typeof roadValues)[number];

export const propertyTypeValues = [
  "single_family",
  "condo",
  "townhouse",
  "multi_family",
  "manufactured",
  "land",
  "other",
] as const;

export const listingStatusValues = ["active", "pending", "contingent", "sold", "off_market", "unsure"] as const;

export const stateCodes = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;

export type PropertyTypeName = (typeof propertyTypeValues)[number];
export type ListingStatusName = (typeof listingStatusValues)[number];
export type StateCode = (typeof stateCodes)[number];

export const typesExceptManufactured: PropertyTypeName[] = propertyTypeValues.filter(
  (value) => value !== "manufactured",
);

export type TraitFacts = {
  hvac?: Hvac | null;
  foundation?: Foundation | null;
  garageStalls?: number | null;
  stories?: number | null;
  neighbors?: Neighbors | null;
  hoa?: HoaPresence | null;
  subdivision?: boolean | null;
  jurisdiction?: Jurisdiction | null;
  carpet?: Carpet | null;
  road?: Road | null;
  outbuilding?: boolean | null;
  fenced?: boolean | null;
  finishedBasement?: boolean | null;
  appliances?: boolean | null;
};

export type BuyerBrief = {
  allowedPropertyTypes: PropertyTypeName[] | null;
  allowedStatuses: ListingStatusName[] | null;
  allowedCities: string[] | null;
  allowedStates: StateCode[] | null;
  allowedZips: string[] | null;
  minAcres: number | null;
  maxAcres: number | null;
  minSqft: number | null;
  maxSqft: number | null;
  minBeds: number | null;
  maxBeds: number | null;
  minBaths: number | null;
  maxBaths: number | null;
  minParkingSpaces: number | null;
  maxParkingSpaces: number | null;
  minStories: number | null;
  maxStories: number | null;
  minPriceCents: number | null;
  minPricePerSqftCents: number | null;
  maxPricePerSqftCents: number | null;
  minYearBuilt: number | null;
  maxYearBuilt: number | null;
  minDaysOnMarket: number | null;
  maxDaysOnMarket: number | null;
  maxHoaMonthlyCents: number | null;
  maxTaxAnnualCents: number | null;
  requireForcedAir: boolean;
  foundationCrawlOrBasement: boolean;
  minGarageStalls: number | null;
  maxGarageStalls: number | null;
  neighborsNoneOrMinimal: boolean;
  hoaNone: boolean;
  noSubdivision: boolean;
  outsideCity: boolean;
  carpetNoneOrMinimal: boolean;
  quietRoad: boolean;
  maxPriceCents: number | null;
  bonusOutbuilding: boolean;
  bonusFenced: boolean;
  bonusFinishedBasement: boolean;
  bonusAppliances: boolean;
};

export const blankBrief: BuyerBrief = {
  allowedPropertyTypes: null,
  allowedStatuses: null,
  allowedCities: null,
  allowedStates: null,
  allowedZips: null,
  minAcres: null,
  maxAcres: null,
  minSqft: null,
  maxSqft: null,
  minBeds: null,
  maxBeds: null,
  minBaths: null,
  maxBaths: null,
  minParkingSpaces: null,
  maxParkingSpaces: null,
  minStories: null,
  maxStories: null,
  minPriceCents: null,
  minPricePerSqftCents: null,
  maxPricePerSqftCents: null,
  minYearBuilt: null,
  maxYearBuilt: null,
  minDaysOnMarket: null,
  maxDaysOnMarket: null,
  maxHoaMonthlyCents: null,
  maxTaxAnnualCents: null,
  requireForcedAir: false,
  foundationCrawlOrBasement: false,
  minGarageStalls: null,
  maxGarageStalls: null,
  neighborsNoneOrMinimal: false,
  hoaNone: false,
  noSubdivision: false,
  outsideCity: false,
  carpetNoneOrMinimal: false,
  quietRoad: false,
  maxPriceCents: null,
  bonusOutbuilding: false,
  bonusFenced: false,
  bonusFinishedBasement: false,
  bonusAppliances: false,
};

export const starterBrief: BuyerBrief = {
  allowedPropertyTypes: [...typesExceptManufactured],
  allowedStatuses: null,
  allowedCities: null,
  allowedStates: null,
  allowedZips: null,
  minAcres: 1,
  maxAcres: null,
  minSqft: 1700,
  maxSqft: null,
  minBeds: 3,
  maxBeds: null,
  minBaths: 2,
  maxBaths: null,
  minParkingSpaces: null,
  maxParkingSpaces: null,
  minStories: null,
  maxStories: null,
  minPriceCents: null,
  minPricePerSqftCents: null,
  maxPricePerSqftCents: null,
  minYearBuilt: null,
  maxYearBuilt: null,
  minDaysOnMarket: null,
  maxDaysOnMarket: null,
  maxHoaMonthlyCents: null,
  maxTaxAnnualCents: null,
  requireForcedAir: false,
  foundationCrawlOrBasement: false,
  minGarageStalls: 2,
  maxGarageStalls: null,
  neighborsNoneOrMinimal: false,
  hoaNone: false,
  noSubdivision: false,
  outsideCity: false,
  carpetNoneOrMinimal: false,
  quietRoad: false,
  maxPriceCents: 60_000_000,
  bonusOutbuilding: false,
  bonusFenced: false,
  bonusFinishedBasement: false,
  bonusAppliances: false,
};

// The brief that scores every home (docs/specs/decision-room.md): the saved brief, or until Save
// brief the starter. The homes list, the home page, and the Brief page all score with this one.
export function effectiveBrief(saved: BuyerBrief | null): BuyerBrief {
  return saved ?? starterBrief;
}
