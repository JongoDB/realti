// docs/specs/search-management.md — shared by the list, page, and header menu.
export const searchManagementCopy = {
  newSearch: "New search",
  owned: "Searches you own",
  shared: "Shared with you",
  sharedBy: (buyer: string) => `Shared by ${buyer}`,
  cancel: "Cancel",
};

// docs/specs/search-management.md — Leave search.
export const leaveSearchCopy = {
  section: "Leave this search",
  buyerFallback: "The buyer",
  title: (search: string) => `Leave ${search}?`,
  body: (buyer: string) => `You'll lose access to this search now. Your votes, comments and the homes you added stay. ${buyer} can invite you again.`,
  dealWarning: "You're on this home's deal. Leaving removes you from it and unassigns your open steps.",
  confirm: "Leave search",
  left: "You left the search.",
};
