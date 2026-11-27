// Add home and Edit facts (docs/specs/ui-overhaul.md § Add home, § Copy). The strings the older
// specs pin (the bulk form's label, helper, and button) stay in lib/copy.ts and are reused here.
import {
  addHomeLabel,
  addTheseHomesLabel,
  pastedLinkLabel,
  pasteLinksHelper,
  pasteLinksLabel,
  pasteLinksPlaceholder,
  saveHomeLabel,
} from "../copy";
import { listNames } from "../names";
import type { ListingLimitFailure } from "../rate-limits";

export function listingLimitMessage(limit: Pick<ListingLimitFailure, "code" | "retryAfter">): string {
  if (limit.code === "limit_unavailable") return "We couldn’t check the limit. Try again in a few minutes.";
  const minutes = Math.max(1, Math.ceil((limit.retryAfter ?? 60) / 60));
  return `You’ve reached your listing-read limit. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}, or add the home’s facts yourself.`;
}

export const addCopy = {
  title: addHomeLabel,
  close: "Close",
  linkLabel: "Listing link",
  linkHelper: "Zillow, Redfin, Realtor.com, or any listing page.",
  paste: "Paste",
  clear: "Clear",
  reading: (site: string) => `Reading ${site}…`,
  read: (site: string) => `Read from ${site}. Check the facts below.`,
  linkOnly: "Saved as a link. Add the facts you want to compare.",
  // Follows the read's own "The listing site did not return the page." when the address comes
  // from the link, as the refused read's notice does.
  addressFromLink: "The address is from the link.",
  checkFacts: "Check the facts",
  moreFacts: "More facts",
  moreFactsHint: "Taxes, parking, and more",
  addValue: "Add",
  from: (site: string) => `from ${site}`,
  check: "Check",
  done: "Done",
  byHand: "Enter facts by hand",
  severalLead: "Adding several homes?",
  severalLink: "Paste a list of links",
  bulkTitle: "Add several homes",
  bulkLabel: pasteLinksLabel,
  bulkHelper: pasteLinksHelper,
  bulkPlaceholder: pasteLinksPlaceholder,
  bulkSubmit: addTheseHomesLabel,
  submit: addHomeLabel,
  // Under Add home while the link is blank, including with facts entered by hand.
  needsSomething: "Add a listing link, even when entering facts by hand.",
  willSee: (names: readonly string[]) => `${listNames(names)} will see it on the list.`,
  added: "Home added",
  duplicate: "This home is already saved.",
  openIt: "Open it",
  editTitle: "Edit facts",
  backToHome: "Back to this home",
  pastedLink: pastedLinkLabel,
  readAgain: "Read this listing again",
  save: saveHomeLabel,
  saved: "Home saved",
} as const;

// The fact rows: a label, and how a stored value reads ("1,860 sqft", "$120 a month").
export const factCopy = {
  labels: {
    price: "Price",
    beds: "Beds",
    baths: "Baths",
    sqft: "Living area",
    lotSqft: "Lot",
    propertyType: "Home type",
    status: "Status",
    hoa: "HOA",
    garage: "Garage",
    yearBuilt: "Year built",
    stories: "Stories",
    address: "Address",
    addressLine: "Street address",
    city: "City",
    state: "State",
    zip: "ZIP",
    tax: "Annual tax",
    daysOnMarket: "Days on market",
    parkingSpaces: "Parking spaces",
    garageStalls: "Garage stalls",
    hvac: "Heat and cool",
    foundation: "Foundation",
    neighbors: "Neighbors",
    hoaPresence: "Has an HOA",
    subdivision: "Subdivision",
    jurisdiction: "City limits",
    carpet: "Carpet",
    road: "Road",
    outbuilding: "Outbuilding",
    fenced: "Fenced yard",
    finishedBasement: "Finished basement",
    appliances: "Appliances included",
    summary: "Your summary",
  },
  summaryHelper: "Do not paste the listing description.",
  units: {
    sqft: "sqft",
    acres: (text: string) => (text === "1" ? "acre" : "acres"),
    perMonth: "a month",
    perYear: "a year",
    days: (count: number) => (count === 1 ? "day" : "days"),
  },
  // "52,272 sqft is 1.2 acres": the lot editor's live helper.
  lotInAcres: (sqft: string, acres: string) => `${sqft} sqft is ${acres} ${acres === "1" ? "acre" : "acres"}.`,
  none: "None",
  yes: "Yes",
  no: "No",
  choices: {
    hvac: { forced_air: "Forced air", other: "Other" },
    foundation: { crawl: "Crawl space", basement: "Basement", slab: "Slab", other: "Other" },
    neighbors: { none: "None", minimal: "Minimal", typical: "Typical", close: "Close" },
    hoaPresence: { yes: "Yes", none: "No" },
    jurisdiction: { outside_city: "Outside city limits", inside_city: "Inside city limits" },
    carpet: { none: "None", minimal: "Minimal", extensive: "Extensive" },
    road: { quiet: "Quiet", moderate: "Moderate", highway: "Highway" },
  },
} as const;
