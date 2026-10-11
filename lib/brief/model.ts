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

export type TraitFacts = {
  hvac?: Hvac | null;
  foundation?: Foundation | null;
  garageStalls?: number | null;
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
  excludeManufactured: boolean;
  minAcres: number | null;
  minSqft: number | null;
  minBeds: number | null;
  minBaths: number | null;
  requireForcedAir: boolean;
  foundationCrawlOrBasement: boolean;
  minGarageStalls: number | null;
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
  excludeManufactured: false,
  minAcres: null,
  minSqft: null,
  minBeds: null,
  minBaths: null,
  requireForcedAir: false,
  foundationCrawlOrBasement: false,
  minGarageStalls: null,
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
  excludeManufactured: true,
  minAcres: 1,
  minSqft: 1700,
  minBeds: 3,
  minBaths: 2,
  requireForcedAir: true,
  foundationCrawlOrBasement: true,
  minGarageStalls: 2,
  neighborsNoneOrMinimal: true,
  hoaNone: true,
  noSubdivision: true,
  outsideCity: true,
  carpetNoneOrMinimal: true,
  quietRoad: true,
  maxPriceCents: 60_000_000,
  bonusOutbuilding: true,
  bonusFenced: true,
  bonusFinishedBasement: true,
  bonusAppliances: true,
};
