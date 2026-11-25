// Copy for the homes list (docs/specs/ui-overhaul.md § Homes list). It lives here, not in
// lib/copy.ts, so the screen PRs that run in parallel don't edit the same file.
import type { Role } from "../authz";
import { describeBrief } from "../brief/format";
import type { BuyerBrief } from "../brief/model";
import { propertyPhrase, statusPhrase } from "../criteria/format";
import type { VoteValue } from "../homes/collaborate";
import { formatMoney } from "../money";
import type { ListingLimitFailure } from "../rate-limits";
import { listingLimitMessage } from "./add";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// "$600k", "$437.5k", "$1.25M": a price short enough for a chip.
export function shortMoney(cents: number) {
  const dollars = cents / 100;
  const trim = (value: number) => String(Math.round(value * 100) / 100);
  if (dollars >= 1_000_000) return `$${trim(dollars / 1_000_000)}M`;
  if (dollars >= 1_000) return `$${trim(dollars / 1_000)}k`;
  return formatMoney(cents);
}

function range(min: string | null, max: string | null, unit: (text: string) => string) {
  if (min && max) return unit(`${min}–${max}`);
  if (min) return unit(`${min}+`);
  if (max) return `Up to ${unit(max)}`;
  return null;
}

function numberText(value: number | null) {
  return value == null ? null : value.toLocaleString("en-US");
}

// The brief as short chips for the desktop rail, in the mockup's order (docs/mockups/
// DesktopHomes.dc.html): price, beds, baths, size, lot, garage, home type. Every other rule
// reads as describeBrief's sentence for it.
export function briefChips(brief: BuyerBrief): string[] {
  const minPrice = brief.minPriceCents == null ? null : shortMoney(brief.minPriceCents);
  const maxPrice = brief.maxPriceCents == null ? null : shortMoney(brief.maxPriceCents);
  const price = minPrice && maxPrice ? `${minPrice}–${maxPrice}` : minPrice ? `${minPrice}+` : maxPrice ? `Up to ${maxPrice}` : null;
  const minAcres = numberText(brief.minAcres);
  const maxAcres = numberText(brief.maxAcres);
  const acresWord = (text: string) => (text === "1+" || text === "1" ? "acre" : "acres");
  const chips = [
    price,
    range(numberText(brief.minBeds), numberText(brief.maxBeds), (text) => `${text} ${text === "1+" || text === "1" ? "bed" : "beds"}`),
    range(numberText(brief.minBaths), numberText(brief.maxBaths), (text) => `${text} ${text === "1+" || text === "1" ? "bath" : "baths"}`),
    range(numberText(brief.minSqft), numberText(brief.maxSqft), (text) => `${text} sqft`),
    range(minAcres, maxAcres, (text) => `${text} ${acresWord(text)}`),
    brief.minGarageStalls == null ? null : `${brief.minGarageStalls}-car garage`,
    ...(brief.allowedPropertyTypes ?? []).map((type) => propertyPhrase(type)),
  ];
  const rest = describeBrief({
    ...brief,
    minPriceCents: null,
    maxPriceCents: null,
    minBeds: null,
    maxBeds: null,
    minBaths: null,
    maxBaths: null,
    minSqft: null,
    maxSqft: null,
    minAcres: null,
    maxAcres: null,
    minGarageStalls: null,
    allowedPropertyTypes: null,
  }).required;
  return [...chips.filter((chip): chip is string => chip != null), ...rest];
}

export type ListPile = "all" | "turn" | "worth" | "check" | "ruled";

const roleWords: Record<Role, string> = { buyer: "buyer", partner: "partner", family: "family", realtor: "buyer's agent" };

export const listCopy = {
  title: "Homes",
  saved: (count: number) => `${count} saved`,
  // The desktop subtitle: "4 saved. 2 are waiting on your vote."
  summary: (saved: number, waiting: number) => {
    if (saved === 0) return "0 saved.";
    if (waiting === 0) return `${saved} saved. You're all caught up.`;
    return `${saved} saved. ${waiting} ${waiting === 1 ? "is" : "are"} waiting on your vote.`;
  },
  results: (count: number) => plural(count, "home", "homes"),
  switchSearch: (searchName: string) => `Switch search, current: ${searchName}`,
  listNotice: "Import result",
  search: {
    label: "Search homes",
    placeholder: "Address, city, or ZIP",
  },
  piles: {
    all: "All",
    turn: "Your turn",
    worth: "Worth a look",
    check: "Check these",
    ruled: "Ruled out",
  } satisfies Record<ListPile, string>,
  pilesLabel: "Show",
  sort: {
    button: (label: string) => `Sort, ${label}`,
    menu: "Sort homes",
  },
  filters: {
    title: "Filters",
    description: "Narrow the list. The pile chips and search still apply.",
    button: (active: number) => (active > 0 ? `Filters, ${active} active` : "Filters"),
    show: (count: number) => `Show ${plural(count, "home", "homes")}`,
    clear: "Clear filters",
    any: "Any",
    anyone: "Anyone",
    noMax: "No max",
    groupBy: "Group by",
    groupNone: "None",
    groups: { city: "City", status: "Status", type: "Home type", site: "Listing site", added: "Added by" },
    myVote: "Your vote",
    votes: { yes: "Yes", maybe: "Maybe", no: "No", unvoted: "Not voted" } satisfies Record<VoteValue | "unvoted", string>,
    status: "Listing status",
    homeType: "Home type",
    notEntered: "Not entered",
    site: "Listing site",
    sites: { zillow: "Zillow", redfin: "Redfin", realtor: "Realtor.com", other: "Other sites" },
    addedBy: "Added by",
    formerMember: (name: string) => `${name}, former member`,
    beds: "Beds",
    baths: "Baths",
    maxPrice: "Price at most",
    maxPriceHint: "In dollars, like 600,000.",
    added: "Added between",
    addedFrom: "From",
    addedThrough: "Through",
  },
  card: {
    more: (street: string) => `More actions for ${street}`,
    openHome: "Open home",
    openOn: (site: string) => `Open on ${site}`,
    copyAddress: "Copy address",
    copied: "Copied",
    copyFailed: "Couldn't copy the address. Select it on the home page instead.",
    remove: "Remove home",
    removed: (street: string) => `Removed ${street}`,
    yourTurnToVote: "Your turn to vote",
    yourTurn: "Your turn",
    comments: (count: number) => (count === 1 ? " comment" : " comments"),
    voteOn: (street: string) => `Vote on ${street}`,
    voted: (vote: VoteValue) => `Voted ${vote}`,
    cleared: "Vote cleared",
    undo: "Undo",
  },
  empty: {
    title: "No homes yet",
    body: "Paste a link from Zillow, Redfin, or Realtor.com to add the first one.",
    add: "Add home",
    filteredTitle: "No homes match these filters",
    filteredBody: "Try a different search, or clear the filters to see every home.",
    caughtUpTitle: "You're all caught up",
    caughtUpBody: "Every home has your vote. New homes the household adds show up here.",
    clear: "Clear filters",
  },
  // Homes saved before Realti kept the listing's photos (docs/specs/listing-gallery.md § Backfill).
  photos: {
    missing: (count: number) =>
      count === 1 ? "1 home is missing listing photos." : `${count} homes are missing listing photos.`,
    get: "Get listing photos",
    // A miss is usually the listing site limiting reads, so a short wait and another run fills it in.
    found: (found: number, tried: number, limit: ListingLimitFailure | undefined) => {
      const homes = tried === 1 ? "home" : "homes";
      const summary = found === tried
        ? `Found photos for ${tried} ${homes}.`
        : `Found photos for ${found} of ${tried} ${homes}.`;
      if (limit) return `${summary} ${listingLimitMessage(limit)}`;
      if (found === tried) return summary;
      return `${summary} Listing sites limit how often Realti can read them, so try again in a few minutes.`;
    },
  },
  getStarted: {
    title: "Get started",
    body: "Three steps to a search the whole household can use.",
    hide: "Hide Get started",
    done: " (done)",
    steps: {
      home: { title: "Add a home", body: "Paste a link from Zillow, Redfin, or Realtor.com." },
      brief: { title: "Set your brief", body: "Every home is scored against it." },
      invite: { title: "Invite your household and buyer's agent", body: "They vote and comment with you." },
    },
  },
  rail: {
    label: "Household",
    brief: "Your brief",
    // The brief is the buyer's; everyone else reads it.
    briefOther: "The brief",
    editBrief: "Edit brief",
    seeBrief: "See brief",
    reviewBrief: "Review brief",
    starter: "Starter brief. Review and save it to make it yours.",
    starterOther: (buyer: string) => `Starter brief. ${buyer} hasn't saved one yet.`,
    theBuyer: "The buyer",
    noBrief: "No brief yet.",
    setBrief: "Set your brief",
    noBriefOther: (buyer: string) => `${buyer} hasn't set one yet.`,
    people: "People",
    role: (role: Role) => roleWords[role],
    toVote: (count: number) => (count === 0 ? "All voted" : `${count} to vote`),
    invite: "Invite someone",
  },
} as const;

// The status phrases the Filters sheet offers, in the order a buyer thinks of them.
export const filterStatuses = ["active", "pending", "contingent", "sold", "off_market", "unsure"].map((value) => ({
  value,
  label: statusPhrase(value),
}));

export const filterHomeTypes = ["single_family", "condo", "townhouse", "multi_family", "manufactured", "land", "other"].map(
  (value) => ({ value, label: propertyPhrase(value) }),
);
