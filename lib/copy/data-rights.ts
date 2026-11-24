// docs/specs/data-rights.md, amended by search-management.md: search deletion only.
export const dataRightsCopy = {
  deleteSearch: "Delete search",
  searchCap: "You own 5 searches, the most one person can own. Delete or rename one you no longer use. A deleted search counts until it's erased, about a week later.",
  title: (name: string) => `Delete ${name}?`,
  body: "This removes this household's homes, Plan, deal history, comments, notes and documents for everyone. Access is suspended now. You have 7 days to undo.",
  confirmation: "Type the search name to confirm",
  scheduledTitle: "Search scheduled for deletion",
  notice: (date: string) => `The buyer scheduled this search for deletion on ${date}`,
  deadline: (date: string) => `Erasure starts after ${date}. Status stays here until database and file cleanup finish. Backup copies expire separately.`,
  undo: "Undo deletion",
  cancelled: "Deletion cancelled. Your current access is restored.",
  erasing: "Erasure in progress. Access remains suspended.",
  delayed: "Deletion delayed · Your data stays unavailable while Realti retries.",
  cleanupPending: "Live database records have been erased. File cleanup is pending. Access remains suspended.",
  allSearches: "All searches",
  confirmTitle: "Confirm it's you",
  confirmBody: "Sign in again before deleting this search or undoing its deletion.",
  sendCode: "Email me a code",
  codeSent: (email: string) => `Enter the sign-in code sent to ${email}.`,
  errors: {
    deletion_disabled: "Search deletion is unavailable right now.",
    reauth_required: "Sign in again to continue.",
    confirmation_mismatch: "Type the search name exactly as shown.",
    not_found: "That isn't available anymore. It may have been removed.",
    forbidden: "Only the buyer can delete this search or undo its deletion.",
    validation: "Check the search name and try again.",
    undone: "This deletion was undone. Start again if you still want to delete this search.",
    deletion_too_late: "The undo deadline has passed. Access remains suspended.",
    unauthenticated: "Sign in again to continue.",
  },
  fallbackError: "Couldn't confirm the result. Reload to check the search's status.",
};

export function deletionError(code: string) {
  return dataRightsCopy.errors[code as keyof typeof dataRightsCopy.errors] ?? dataRightsCopy.fallbackError;
}

export function deletionTimestamp(date: Date) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "long", timeZone: "UTC" }).format(date);
}
