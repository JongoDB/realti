// Plain-language messages for the codes server commands return.
// Screens show errorMessage(code) and never the raw code (docs/specs/ui-overhaul.md).

export const errorCodes = [
  "validation",
  "not_found",
  "unauthenticated",
  "forbidden",
  "illegal_transition",
  "immutable",
  "invalid_url",
  "https_required",
  "host_not_allowed",
  "duplicate_home",
  "home_cap",
  "photo_type",
  "photo_too_large",
  "photo_cap",
  "invite_revoked",
  "invite_expired",
  "invite_email_mismatch",
  "invite_rate",
  "already_member",
  "role_cap",
  "owner_already_has_search",
  "offer_open_exists",
  "offer_history_exists",
  "criterion_cap",
  "comment_rate",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

export const fallbackErrorMessage = "Something went wrong. Try again.";

// Voice: say what happened and what to do next, in one or two sentences.
// No codes, no apologies, no blame.
const messages: Record<ErrorCode, string> = {
  validation: "Check the highlighted fields and try again.",
  not_found: "That isn't available anymore. It may have been removed.",
  unauthenticated: "Sign in to keep going.",
  forbidden: "Your role in this search can't do that.",
  illegal_transition: "That request already changed. Refresh to see where it stands.",
  immutable: "This request can't be edited anymore.",
  invalid_url: "That doesn't look like a link. Copy the full address from your browser and paste it again.",
  https_required: "Use the full link, starting with https://.",
  host_not_allowed: "Realti can't use links from that site.",
  photo_type: "Use a JPEG, PNG, or WebP photo.",
  photo_too_large: "That photo is over 4 MB. Choose a smaller one.",
  photo_cap: "This home has as many photos as it can hold. Remove one to add another.",
  invite_revoked: "This invite was canceled. Ask the buyer to send a new one.",
  invite_rate: "You've sent a lot of invites in a short time. Try again later.",
  already_member: "They're already in this search.",
  role_cap: "This search already has as many people in that role as it allows.",
  offer_open_exists: "This home already has an open offer request. Withdraw it before starting another.",
  offer_history_exists: "This home stays because a request was already sent for it.",
  criterion_cap: "The brief can't hold more rules. Remove one to add another.",
  comment_rate: "You've posted a lot of comments in a short time. Try again in a few minutes.",
  duplicate_home: "This home is already saved. Open it from your list.",
  home_cap: "This search holds 200 homes, the most it can. Remove one to add another.",
  invite_expired: "This invite has expired. Ask the person who invited you to send a new one.",
  invite_email_mismatch:
    "This invite went to a different email. Sign out, then sign in with the email the invite was sent to.",
  owner_already_has_search: "You already have your own search. You can still join others when you're invited.",
};

export function isErrorCode(code: string): code is ErrorCode {
  return (errorCodes as readonly string[]).includes(code);
}

export function errorMessage(code: string | null | undefined): string {
  if (!code || !isErrorCode(code)) return fallbackErrorMessage;
  return messages[code] || fallbackErrorMessage;
}
