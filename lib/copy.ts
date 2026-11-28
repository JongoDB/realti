import type { Fit } from "./brief/score";
import type { VoteValue } from "./homes/collaborate";
import type { HomeSort } from "./homes/sort-list";
import type { Source } from "./listings/parse-url";

export const pasteLinksLabel = "Paste listing links";

export const pasteLinksHelper =
  "One listing link on each line. A page of links from Zillow, Redfin, or Realtor.com is read once. Homes already saved are skipped.";

export const pasteLinksPlaceholder = "Paste a listing link on each line.";

export const addTheseHomesLabel = "Add these homes";

export const photoHelper =
  "Upload photos you took or have rights to use. Don't upload the listing site's photos.";

export const addHomeLabel = "Add home";

export const saveHomeLabel = "Save home";

export const removeHomeLabel = "Remove home";

export const homeStaysCopy = "This home stays. A request was already sent.";

export const clearVoteLabel = "Clear vote";

export const criteriaEmpty = "No must-haves or must-nots yet.";

export const signOutLabel = "Sign out";

export const summaryHelper = "Your summary. Do not paste the listing description.";

export const factsYouEntered = "Facts you entered";

export const pastedLinkLabel = "Pasted link";

export const offerVisibilityDisclaimer =
  "The price, contingencies, and note will be visible to your buyer's agent.";

export const sendToRealtorLabel = "Send to buyer's agent";

export const waitingOnRealtorLabel = "Waiting on buyer's agent";

export const buyerWithdrewRequest = "The buyer withdrew the request.";

export const offerAcknowledgedEmail = "Your buyer's agent acknowledged the request.";

// The homes list sort button and its options (docs/specs/ui-overhaul.md § Homes list).
export const homeSortLabels = {
  fit: "Best fit first",
  new: "Newest",
  "price-asc": "Price low to high",
  "price-desc": "Price high to low",
} as const satisfies Record<HomeSort, string>;

const listingSiteNames: Record<Exclude<Source, "other">, string> = {
  zillow: "Zillow",
  redfin: "Redfin",
  realtor: "Realtor.com",
};

// The listing site's name for a credit or a link ("Image via Zillow", "Open on Zillow"), or
// null for a plain link, which has no listing site.
export function listingSiteName(source: Source): string | null {
  return source === "other" ? null : listingSiteNames[source];
}

const voteWords: Record<VoteValue, string> = { yes: "Yes", maybe: "Maybe", no: "No" };

// Lower-cases a sentence's first letter to follow a colon, unless it starts an acronym ("ZIP").
function afterColon(sentence: string) {
  return /^[A-Z][a-z]/.test(sentence) ? sentence[0].toLowerCase() + sentence.slice(1) : sentence;
}

// The shared home components (components/realti): image, price, stats, fit, and votes.
export const homeCopy = {
  imageCredit: (site: string) => `Image via ${site}`,
  // A home's photos (docs/specs/listing-gallery.md § Homes list cards).
  photoAlt: (street: string, index: number, total: number) => `${street}, photo ${index} of ${total}`,
  previousPhoto: "Previous photo",
  nextPhoto: "Next photo",
  seeAllPhotos: (count: number) => `See all ${count} photos`,
  // A card's photo strip, a group a keyboard can step through.
  photosOf: (street: string) => `Photos of ${street}`,
  // The card's last panel, as a link.
  seeAllPhotosOf: (count: number, street: string) => `See all ${count} photos of ${street}`,
  // Realti doesn't record whether a home's link was ever read, so the placeholder says only this.
  noPhoto: "No photo yet.",
  // Only where the viewer can add one (the home page's Add photos), for buyer and partner.
  addPhoto: "Add a photo you took.",
  priceNotEntered: "Price not entered",
  // A listing price hidden while its site's display is off (docs/specs/listing-feed.md, RLT-82a-2c; Jon Q380 B1).
  priceNotOnFile: "Not on file · Ask your agent",
  // Its two parts, for the headline that links "Ask your agent" to People when there's an agent.
  notOnFile: "Not on file",
  askYourAgent: "Ask your agent",
  statUnits: { beds: "bd", baths: "ba", sqft: "sqft", acres: "ac" },
  statLabels: {
    beds: (count: number) => (count === 1 ? "bed" : "beds"),
    baths: (count: number) => (count === 1 ? "bath" : "baths"),
    sqft: "sqft",
    acres: (text: string) => (text === "1" ? "acre" : "acres"),
    built: "built",
  },
  fit: (fit: Fit) => (fit.fail > 0 ? `Misses ${fit.fail} of ${fit.total}` : `${fit.pass} of ${fit.total} fit`),
  ruledOut: (missLabel: string) => `Ruled out: ${afterColon(missLabel)}`,
  vote: voteWords,
  yourVote: "Your vote",
  voted: (name: string, vote: VoteValue) => `${name} voted ${vote}`,
  noVotes: "No votes yet",
  voteSummary: (counts: Record<VoteValue, number>) => {
    const parts = (["yes", "maybe", "no"] as const).filter((vote) => counts[vote] > 0).map((vote) => `${counts[vote]} ${vote}`);
    return parts.length > 0 ? parts.join(", ") : "No votes yet";
  },
  cancel: "Cancel",
  removeTitle: (street: string) => `Remove ${street}?`,
  removeBody: "Votes, notes, and comments on it are deleted.",
  removeConfirm: removeHomeLabel,
} as const;

// The app frame (docs/specs/ui-overhaul.md § App frame and navigation) and the pages it falls
// back to while a page loads, fails, or is missing (§ Errors, loading, not found).
export const frameCopy = {
  tabs: { homes: "Homes", offers: "Offers", add: addHomeLabel, plan: "Plan", brief: "Brief", people: "People" },
  sectionsNav: "Search sections",
  home: "Realti, home",
  // The account menu's button, named for whose menu it is.
  accountMenu: (who: string) => `Your account, ${who}`,
  allSearches: "All searches",
  searchSettings: "Search settings",
  // The menu item that opens /account (docs/specs/sign-in-and-account.md § Account page).
  account: "Account",
  signOut: signOutLabel,
  switchSearch: (searchName: string) => `Switch search, current: ${searchName}`,
  // A tab's name when it carries a count badge.
  waiting: (label: string, count: number) => `${label}, ${count} waiting`,
  failed: {
    title: "This page didn't load",
    body: "Try again. If it keeps happening, go back to your homes.",
    retry: "Try again",
    backToHomes: "Back to homes",
    documentTitle: "This page didn't load · Realti",
  },
  notFound: {
    title: "Page not found",
    body: "The link may be old, or you may not have access to this search.",
    toSearches: "Go to your searches",
    backToHomes: "Back to homes",
  },
  loading: "Loading",
  loadingHome: "Loading home",
} as const;
