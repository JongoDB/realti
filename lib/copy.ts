export const emptyHomesList =
  "Paste a listing link and enter the facts you want to compare. Realti does not download listings from Zillow, Redfin, or Realtor.com.";

export const listingUrlHelper =
  "We only read the link text to tell which site it is. We don't open the page.";

export const openListingLabel = "Open listing";

export const photoHelper =
  "Upload photos you took or have rights to use. Don't upload the listing site's photos.";

export const saveHomeLabel = "Save home";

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

export function formatVoteLine(tally: { yes: number; maybe: number; no: number; unvoted: number }) {
  const line = `Yes ${tally.yes} · Maybe ${tally.maybe} · No ${tally.no}`;
  if (tally.unvoted === 1) return `${line} 1 hasn't voted`;
  if (tally.unvoted > 1) return `${line} ${tally.unvoted} haven't voted`;
  return line;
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
