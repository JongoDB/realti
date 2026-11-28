// The home detail page (docs/specs/ui-overhaul.md § Home detail, § Copy). Kept apart from
// lib/copy.ts so the screen PRs that run in parallel don't edit the same file.
//
// <realtor> is the realtor's name, or "your buyer's agent" when the search has none (realtorName in
// lib/names.ts). Copy that starts a sentence with it capitalizes it first.

import type { VoteValue } from "../homes/collaborate";

const voteWord: Record<VoteValue, string> = { yes: "yes", maybe: "maybe", no: "no" };

// "your buyer's agent" starts a sentence as "Your buyer's agent"; a first name is already capitalized.
export function sentenceStart(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const detailCopy = {
  // Images
  backToHomes: "Back to homes",
  allHomes: "All homes",
  share: "Share",
  moreActions: "More actions",
  linkCopied: "Link copied",
  // The hero's count pill and the viewer's header (docs/specs/listing-gallery.md § Home page).
  photoCount: (index: number, total: number) => `${index} / ${total}`,
  // The same position as a screen reader reads it.
  photoPosition: (index: number, total: number) => `${index} of ${total}`,
  openPhoto: (index: number, total: number) => `Open photo ${index} of ${total}`,
  // A viewer thumbnail.
  showPhoto: (index: number, total: number) => `Show photo ${index} of ${total}`,
  allPhotos: (total: number) => (total === 1 ? "View photo" : `See all ${total} photos`),
  // A listing photo's link to the listing, in the viewer.
  viewOnSite: (site: string) => `View on ${site}`,
  // A household photo's credit. name is "you" for the viewer's own photo.
  addedBy: (name: string) => `Added by ${name}`,
  photosTitle: "Photos",
  addPhotos: "Add photos",
  uploading: "Uploading",
  photosAdded: (count: number) => (count === 1 ? "Photo added" : `${count} photos added`),
  deletePhoto: "Delete photo",
  deletePhotoTitle: "Delete this photo?",
  deletePhotoBody: "It's removed for everyone in this search.",
  photoDeleted: "Photo deleted",
  closePhotos: "Close photos",
  noPhotosYet: "No photos yet.",

  // Header
  untitledHome: "Saved home",
  // Who saved the home, and when. name is "you" when the viewer added it.
  addedOn: (name: string, date: string, formerMember: boolean) =>
    formerMember ? `Added by ${name}, former member, on ${date}` : `Added by ${name} on ${date}`,
  openOn: (site: string) => `Open on ${site}`,
  copyAddress: "Copy address",
  // docs/specs/property-map.md (RLT-190).
  satelliteView: "Satellite view",
  trafficView: "Traffic",
  opensGoogleMaps: "Opens Google Maps in a new tab",
  viewOnGoogleMaps: "View on Google Maps",
  // True for both link kinds: the URL carries the home's point or postal address (Darlene M on #107).
  mapNote: "Google Maps sees only this home's location, not your notes or household.",
  addressCopied: "Address copied",
  perSqft: (money: string) => `${money} per sqft`,

  // Household verdict
  verdictTitle: "Household verdict",
  you: "(you)",
  formerMember: "Former member",
  notVoted: "Not voted yet",

  // Fits your brief
  fitTitle: "Fits your brief",
  fitCount: (pass: number, total: number) => `${pass} of ${total}`,
  addFact: "Add",
  addFactLabel: (rule: string) => `Add the fact for ${rule}`,
  unknownFact: "Not known",
  fitWord: { pass: "Fits:", unknown: "Not known yet:", fail: "Doesn't fit:" },
  extras: (hits: readonly string[], total: number) =>
    hits.length === 0
      ? `0 of ${total} extras.`
      : `${hits.length} of ${total} extras: ${hits.join(", ")}.`,

  // Facts
  factsTitle: "Facts",
  editFacts: "Edit facts",
  readFrom: (site: string, date: string) => `Read from ${site} on ${date}.`,
  noFacts: "No facts yet.",
  summary: "Summary",

  // Conversation
  conversation: "Conversation",
  commentsTab: (count: number) => `Comments ${count}`,
  notesTab: (count: number) => `Household notes ${count}`,
  commentLabel: (realtor: string) => `Comment, visible to ${realtor}`,
  commentPlaceholder: (realtor: string) => `Comment, ${realtor} can see this`,
  // The realtor's own composer: copy never names the viewer in the third person.
  commentEveryone: "Comment, everyone in this search can see this",
  postComment: "Post comment",
  post: "Post",
  commentPosted: "Comment posted",
  noComments: "No comments yet.",
  noteLabel: (realtor: string) => `Household note, hidden from ${realtor}`,
  notePlaceholder: "Note for your household only",
  notesHelper: (realtor: string) => `Only your household sees these. ${sentenceStart(realtor)} doesn't.`,
  postNote: "Post note",
  notePosted: "Note posted",
  noNotes: "No household notes yet.",
  threadActions: (name: string) => `More actions for ${name}'s message`,
  deleteComment: "Delete comment",
  commentDeleted: "Comment deleted",
  deleteNote: "Delete note",
  noteDeleted: "Note deleted",
  editNote: "Edit note",
  editNoteLabel: "Edit household note",
  saveNote: "Save note",
  noteSaved: "Note saved",
  cancel: "Cancel",
  undo: "Undo",

  // Voting
  decide: "Decide",
  yourVote: "Your vote",
  voted: (vote: VoteValue) => `Voted ${voteWord[vote]}`,
  voteCleared: "Vote cleared",
  addNote: "Add note",
  editVoteNote: "Edit note",
  editYourVoteNote: "Edit your vote note",
  addYourVoteNote: "Add a vote note",
  voteNoteTitle: "Your vote note",
  voteNoteLabel: "Vote note",
  voteNoteHelper: (realtor: string) => `Everyone in this search sees your note, including ${realtor}.`,
  voteNoteHelperEveryone: "Everyone in this search sees your note.",
  saveVoteNote: "Save note",
  voteNoteSaved: "Note saved",
  clearVote: "Clear vote",

  // Offer request
  offerTitle: "Ready to make a move?",
  offerBody: (realtor: string) =>
    `Tell ${realtor} your price and contingencies. ${sentenceStart(realtor)} writes the offer, and nothing goes to the seller from Realti.`,
  askToWrite: (realtor: string) => `Ask ${realtor} to write an offer`,
  // With no realtor in the search, a request can't go anywhere yet.
  inviteRealtorBody: "Invite your buyer's agent to send offer requests.",
  inviteRealtor: "Invite buyer's agent",
  startDraft: "Start a draft",
  offerDisclaimer: (realtor: string) =>
    `An offer request goes to ${realtor} only. It is not an offer, and nothing is sent to the seller.`,
  offerSheetTitle: (realtor: string) => `Ask ${realtor} to write an offer`,
  requestTitle: "Offer request",
  yourPrice: "Your price",
  requestedPrice: "Requested price",
  contingencies: "Contingencies",
  otherContingency: "Other contingency",
  noteForRealtor: (realtor: string) => `Note for ${realtor}`,
  saveDraft: "Save draft",
  draftSaved: "Draft saved",
  sendTo: (realtor: string) => `Send to ${realtor}`,
  sentTo: (realtor: string) => `Sent to ${realtor}`,
  // A request's chips, Send, Edit (with Delete draft), Withdraw, and the realtor's Confirm, and its
  // status pill and progress line, are the Offers screen's (offersCopy in lib/copy/rest.ts,
  // components/realti/offer-actions.tsx, lib/offers/status-view.ts).
  confirmNoteLabel: (buyer: string) => `Note for ${buyer}`,
  realtorNote: (name: string) => `${name}:`,

  // Remove
  removeThisHome: "Remove this home",
  homeRemoved: "Home removed",
} as const;
