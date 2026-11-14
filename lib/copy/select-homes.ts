// docs/specs/search-management.md — several homes at once.
export const selectHomesCopy = {
  select: "Select",
  checkbox: (street: string) => `Select ${street}`,
  selected: (n: number) => `${n} selected`,
  selectAll: "Select all",
  clear: "Clear selection",
  remove: "Remove",
  cancel: "Cancel",
  title: (r: number) => r === 0 ? "Nothing to remove" : `Remove ${r} ${r === 1 ? "home" : "homes"}?`,
  body: (r: number) => r === 0 ? "" : `Votes, notes, and comments on ${r === 1 ? "it are" : "them are"} deleted.`,
  kept: (k: number, r: number) => {
    if (!k) return "";
    if (!r) return k === 1 ? "The selected home has an offer request, so it stays." : "Each selected home has an offer request, so they stay.";
    return k === 1 ? "1 selected home has an offer request and will stay." : `${k} selected homes have an offer request and will stay.`;
  },
  confirm: (r: number) => r === 0 ? "Remove" : `Remove ${r} ${r === 1 ? "home" : "homes"}`,
  failed: (n: number) => `Couldn't remove ${n === 1 ? "this home" : "these homes"}. Nothing was removed.`,
  uncertain: "Couldn't confirm the result. Reload to see the list.",
  result: ({ removed: r, kept: k, missing: m }: { removed: number; kept: number; missing: number }) => [
    r ? `Removed ${r} ${r === 1 ? "home" : "homes"}.` : "No homes were removed.",
    k ? k === 1 ? "1 home stays. A request was already sent." : `${k} homes stay. Requests were already sent.` : "",
    m ? `${m} ${m === 1 ? "home was" : "homes were"} already removed.` : "",
  ].filter(Boolean).join(" "),
};
