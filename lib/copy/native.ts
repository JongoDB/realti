export const nativeSignInCopy = {
  title: "Finish signing in in the app",
  body: "Open Realti on your iPhone and type the 6-digit code from this email.",
  browser: "Sign in on this browser instead",
};

export const nativeShellCopy = {
  offline: { title: "You're offline", body: "Realti needs a connection. It will try again when you're back online.", button: "Try again" },
  unreachable: { title: "Couldn't reach Realti", body: "Check your connection and try again.", button: "Try again" },
  server: { title: "Realti isn't responding", body: "Try again in a moment.", button: "Try again" },
  serverUpdate: { title: "This app needs an update on the Realti server", body: "Try again later.", button: "Try again" },
  appUpdate: { title: "Update Realti", body: "This version of the app no longer works. Install the latest build from TestFlight.", button: "Open TestFlight" },
  signIn: { title: "Couldn't sign you in", body: "Sign in again to keep going.", button: "Sign in again" },
  downloads: { title: "Downloads aren't in the app yet", body: "Open Realti in Safari to download this file.", button: "Open in Safari", back: "Back" },
};

export const nativeHomesCopy = {
  open: (street: string) => `Open home, ${street}`,
  vote: (vote: string, street: string) => `${vote}, ${street}`,
  voteFailed: "Couldn't save your vote. Your previous vote is still in place.",
  voteUncertain: "Couldn't confirm your vote. Pull to refresh.",
  voteUnknown: "Vote unknown",
  savedVote: (vote: string) => `Your saved vote is ${vote}.`,
  noSavedVote: "You have no saved vote.",
  voteHomeMissing: "This home is no longer available.",
  member: "Member",
  notOnFile: "Not on file",
  shellBack: "Back",
  loading: "Loading homes",
  more: "More actions",
  retry: "Try again",
  back: "Back",
  applyFilters: "Apply filters",
  dateHint: "YYYY-MM-DD",
  reload: "Reload",
  limited: "Too many requests. Try again in a moment.",
  limitUnavailable: "We couldn’t check the limit. Try again in a few minutes.",
  choose: (label: string, value: string) => `${label}, ${value}`,
  photo: (street: string) => `Photo of ${street}`,
};
