import type { Fit } from "./brief/score";
import type { VoteValue } from "./homes/collaborate";
import type { HomeSort } from "./homes/sort-list";
import type { Source } from "./listings/parse-url";

export const emptyHomesList =
  "Paste a listing link. Realti reads that one page and fills what it can. You confirm before it is saved.";

export const noHomesMatch = "No homes match.";

export const pasteLinksLabel = "Paste listing links";

export const pasteLinksHelper =
  "One listing link on each line. A page of links from Zillow, Redfin, or Realtor.com is read once. Homes already saved are skipped.";

export const pasteLinksPlaceholder = "Paste a listing link on each line.";

export const addTheseHomesLabel = "Add these homes";

export const listingUrlHelper =
  "Paste a Zillow, Redfin, or Realtor.com link. Realti reads that page and fills what it can. You confirm the facts before they are saved.";

export const openListingLabel = "Open listing";

export const photoHelper =
  "Upload photos you took or have rights to use. Don't upload the listing site's photos.";

export const addHomeLabel = "Add home";

export const saveHomeLabel = "Save home";

export const removeHomeLabel = "Remove home";

export const homeStaysCopy = "This home stays. A request was already sent.";

export const duplicateHomeCopy =
  "This link is already saved. The facts on this form were not written.";

export const clearVoteLabel = "Clear vote";

export const criteriaEmpty = "No must-haves or must-nots yet.";

export const signOutLabel = "Sign out";

export const checkEmail = "Check your email";

export const summaryHelper = "Your summary. Do not paste the listing description.";

export const factsYouEntered = "Facts you entered";

export const pastedLinkLabel = "Pasted link";

export const voteNoteHelper =
  "Vote note · visible to everyone in this search, including your realtor";

export function formatVoteLine(tally: { yes: number; maybe: number; no: number; unvoted?: number }) {
  return `Yes ${tally.yes} · Maybe ${tally.maybe} · No ${tally.no}`;
}

export function yourVoteLine(vote: "yes" | "maybe" | "no" | null) {
  if (vote === "yes") return "You: Yes";
  if (vote === "maybe") return "Maybe";
  if (vote === "no") return "No";
  return "You haven't voted";
}

export const householdNoteHelper = "Household note · hidden from your realtor";

export const offerVisibilityDisclaimer =
  "The price, contingencies, and note will be visible to your realtor.";

export const sendToRealtorLabel = "Send to realtor";

export const notAnOfferDisclaimer =
  "This asks your realtor to write an offer. It is not an offer. It is not sent to the listing agent. It does not sign anything or move money.";

export const acknowledgeLabel = "Acknowledge";

export const acknowledgeDisclaimer =
  "Acknowledging means you saw the request. It does not send an offer to the listing agent.";

export const waitingOnRealtorLabel = "Waiting on realtor";

export const offerEmailFailed = "The in-app request is saved and the email did not send.";

export const buyerWithdrewRequest = "The buyer withdrew the request.";

export const offerAcknowledgedEmail = "Your realtor acknowledged the request.";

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
  noImage: "No image from this link.",
  addPhoto: "Add a photo you took.",
  priceNotEntered: "Price not entered",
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
  tabs: { homes: "Homes", offers: "Offers", add: addHomeLabel, brief: "Brief", people: "People" },
  sectionsNav: "Search sections",
  home: "Realti, home",
  account: (who: string) => `Your account, ${who}`,
  allSearches: "All searches",
  searchSettings: "Search settings",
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
