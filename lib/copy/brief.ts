// The brief editor and its read-only view (docs/specs/ui-overhaul.md § Brief, docs/mockups/Brief.dc.html).

function changes(count: number) {
  return count === 1 ? "1 unsaved change" : `${count} unsaved changes`;
}

export const briefCopy = {
  title: "Brief",
  subtitle: "What the household needs. Every home is scored against these rules.",
  // docs/specs/ui-overhaul.md § Copy: "<buyer>" is the buyer's first name.
  readOnly: (buyer: string) => `Only ${buyer} can change the brief.`,
  theBuyer: "the buyer",

  price: {
    title: "Price",
    min: "Minimum",
    max: "Maximum",
    sheet: { min: "Minimum price", max: "Maximum price" },
    input: "Amount",
  },
  rooms: {
    title: "Rooms",
    beds: "Bedrooms",
    baths: "Bathrooms",
    garage: "Garage",
    garageGroup: "Garage stalls",
    any: "Any",
    atLeast: (count: number) => `${count}+`,
  },
  size: {
    title: "Size",
    living: "Living area",
    lot: "Lot",
    minTag: "min",
    maxTag: "max",
    sheet: {
      minSqft: "Minimum living area",
      maxSqft: "Maximum living area",
      minAcres: "Minimum lot",
      maxAcres: "Maximum lot",
    },
    sqftInput: "Square feet",
    acresInput: "Acres",
  },
  noMin: "No min",
  noMax: "No max",
  sqft: (sqft: number) => `${sqft.toLocaleString("en-US")} sqft`,
  presets: "Common choices",
  done: "Done",

  homeType: { title: "Home type", helper: "Leave all off to consider any type." },
  status: { title: "Listing status", helper: "Leave all off to consider any status." },

  where: {
    title: "Where",
    helper: "Leave a list empty to consider anywhere.",
    cities: "Cities",
    states: "States",
    zips: "ZIP codes",
    add: { allowedCities: "Add a city", allowedStates: "Add a state", allowedZips: "Add a ZIP code" },
    remove: (value: string) => `Remove ${value}`,
    invalid: {
      allowedCities: "Use a city name, like Mooresville.",
      allowedStates: "Use a two-letter state, like NC.",
      allowedZips: "Use a five-digit ZIP code, like 28115.",
    },
    full: {
      allowedCities: "The brief holds up to 20 cities. Remove one to add another.",
      allowedStates: "Every state is already in the list.",
      allowedZips: "The brief holds up to 40 ZIP codes. Remove one to add another.",
    },
  },

  mustHave: {
    title: "Must have",
    helper: "A home that misses one is ruled out.",
    flags: {
      requireForcedAir: "Forced air HVAC",
      foundationCrawlOrBasement: "Crawl space or basement",
      neighborsNoneOrMinimal: "Few or no neighbors",
      hoaNone: "No HOA",
      noSubdivision: "Not in a subdivision",
      outsideCity: "Outside city limits",
      carpetNoneOrMinimal: "Little or no carpet",
      quietRoad: "Quiet road",
    },
  },
  niceToHave: {
    title: "Nice to have",
    helper: "Extras never rule a home out.",
    flags: {
      bonusOutbuilding: "Outbuilding",
      bonusFenced: "Fenced yard",
      bonusFinishedBasement: "Finished basement",
      bonusAppliances: "Appliances included",
    },
  },

  moreRules: {
    title: "More rules",
    // The mockup's summary also names Status, which has its own card (spec § Brief).
    summary: "Year built, HOA, taxes, stories, parking, and more",
    set: (count: number) => `${count} set`,
    description: "Leave a field empty for any. A home missing that fact stays unknown.",
    groups: {
      rooms: "Rooms",
      parking: "Parking and stories",
      perSqft: "Price per sqft",
      listing: "From the listing",
    },
    hints: {
      rooms: "0 garage stalls at most means no garage.",
      parking: "Parking counts parking spaces, not garage stalls. 0 at most means none.",
      perSqft: "The price divided by the living area.",
      listing: "0 for HOA means no monthly fee.",
    },
    fields: {
      maxBeds: "Beds at most",
      maxBaths: "Baths at most",
      maxGarageStalls: "Garage stalls at most",
      minParkingSpaces: "Parking spaces at least",
      maxParkingSpaces: "Parking spaces at most",
      minStories: "Stories at least",
      maxStories: "Stories at most",
      minPricePerSqftCents: "Price per sqft at least",
      maxPricePerSqftCents: "Price per sqft at most",
      minYearBuilt: "Year built at least",
      maxYearBuilt: "Year built at most",
      minDaysOnMarket: "Days on market at least",
      maxDaysOnMarket: "Days on market at most",
      maxHoaMonthlyCents: "HOA at most a month",
      maxTaxAnnualCents: "Annual tax at most",
    },
    any: "Any",
  },

  // Under a typed number that the brief can't hold, shown when the field loses focus.
  invalidNumber: {
    minPriceCents: "Use a dollar amount, like 250,000.",
    maxPriceCents: "Use a dollar amount, like 600,000.",
    minSqft: "Use a whole number of square feet.",
    maxSqft: "Use a whole number of square feet.",
    minAcres: "Use a number of acres, like 1 or 0.5.",
    maxAcres: "Use a number of acres, like 1 or 0.5.",
    minBeds: "Use a whole number from 0 to 99.",
    maxBeds: "Use a whole number from 0 to 99.",
    minBaths: "Use a number like 2 or 2.5.",
    maxBaths: "Use a number like 2 or 2.5.",
    minGarageStalls: "Use a whole number from 0 to 30.",
    maxGarageStalls: "Use a whole number from 0 to 30.",
    minParkingSpaces: "Use a number like 1 or 1.5.",
    maxParkingSpaces: "Use a number like 0, 1, or 1.5.",
    minStories: "Use a whole number from 1 to 50.",
    maxStories: "Use a whole number from 1 to 50.",
    minPricePerSqftCents: "Use a dollar amount, like 200.",
    maxPricePerSqftCents: "Use a dollar amount, like 200.",
    minYearBuilt: "Use a year from 1700 to 2100.",
    maxYearBuilt: "Use a year from 1700 to 2100.",
    minDaysOnMarket: "Use a whole number of days, 1 or more.",
    maxDaysOnMarket: "Use a whole number of days.",
    maxHoaMonthlyCents: "Use a dollar amount, like 150.",
    maxTaxAnnualCents: "Use a dollar amount, like 4,500.",
  },

  unsaved: {
    label: "Unsaved brief changes",
    changes,
    notSaved: "This brief isn't saved yet",
    discard: "Discard",
    save: "Save brief",
    saved: "Brief saved. Scores updated.",
  },

  leave: {
    title: "Leave without saving?",
    body: (count: number) => `Your ${changes(count)} to the brief will be lost.`,
    confirm: "Leave",
    cancel: "Keep editing",
  },

  // The read-only view says "any" for a card with no rule in it.
  anyRule: {
    price: "Any price",
    rooms: "Any number of rooms",
    size: "Any size",
    homeType: "Any type",
    status: "Any status",
    where: "Anywhere",
  },

  // Criteria rows saved before the brief existed (docs/specs/buyer-brief.md).
  olderRules: {
    title: "Older rules",
    helper: "Saved before the brief. They don't change a home's fit.",
    counts: (pass: number, fail: number, unknown: number) => `${pass} pass, ${fail} fail, ${unknown} unknown`,
    delete: "Delete",
    deleteLabel: (label: string) => `Delete ${label}`,
    confirmTitle: "Delete this rule?",
  },
} as const;

export type MustHaveKey = keyof typeof briefCopy.mustHave.flags;
export type NiceToHaveKey = keyof typeof briefCopy.niceToHave.flags;
export type MoreRuleKey = keyof typeof briefCopy.moreRules.fields;
