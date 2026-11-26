// Plain-language messages for the codes server commands return.
// Screens show errorMessage(code) and never the raw code (docs/specs/ui-overhaul.md).

import type * as accountDevices from "./account/devices";
import type * as accountPasskeys from "./account/passkeys";
import type * as auth from "./auth";
import type * as authz from "./authz";
import type * as briefCommands from "./brief/commands";
import type * as dealCommands from "./deals/commands";
import type * as stepCommands from "./steps/commands";
import type * as documentCommands from "./documents/commands";
import type * as criteriaCommands from "./criteria/commands";
import type * as collaborate from "./homes/collaborate";
import type * as homeCommands from "./homes/commands";
import type * as importList from "./homes/import-list";
import type * as invites from "./invites";
import { homeCap, maxPhotoBytes } from "./limits";
import { signInCopy } from "./copy/rest";
import { listingLimitMessage } from "./copy/add";
import type * as parseUrl from "./listings/parse-url";
import type * as readListing from "./listings/read-listing";
import type * as members from "./members";
import type * as offersRead from "./offers/read";
import type * as offerTransitions from "./offers/transition";
import type * as photos from "./photos/complete";
import type * as createSearch from "./searches/create-search";
import type * as planDates from "./plans/dates";
import type * as planReview from "./plans/review";
import { completionCopy, planCopy } from "./copy/plan";
import { dataRightsCopy } from "./copy/data-rights";
import type * as searchDeletion from "./data-rights/deletion";

export const errorCodes = [
  "server_error",
  "validation",
  "not_found",
  "unauthenticated",
  "forbidden",
  "illegal_transition",
  "stale_step",
  "step_read_only",
  "generated_step_requires_removal",
  "intake_unreadable",
  "date_ineligible",
  "date_review_required",
  "date_unresolved",
  "stale_proposal",
  "stale_review",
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
  "search_cap",
  "reauth_required",
  "confirmation_mismatch",
  "deletion_disabled",
  "undone",
  "deletion_too_late",
  "offer_open_exists",
  "deal_open_exists",
  "offer_history_exists",
  "remove_failed",
  "criterion_cap",
  "comment_rate",
  "code_invalid",
  "code_expired",
  "passkey_unknown",
  "passkey_failed",
  "no_access",
  "auth_rate",
  "email_rate",
  "listing_read_rate",
  "limit_unavailable",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

export const fallbackErrorMessage = "Something went wrong. Try again.";

// Voice: say what happened and what to do next, in one or two sentences.
// No codes, no apologies, no blame.
const messages: Record<ErrorCode, string> = {
  server_error: "Couldn't finish that request. Try again.",
  auth_rate: signInCopy.authRate(60),
  email_rate: signInCopy.emailRate(60),
  listing_read_rate: listingLimitMessage({ code: "listing_read_rate", retryAfter: 60 }),
  limit_unavailable: signInCopy.limitUnavailable,
  validation: "Check the highlighted fields and try again.",
  not_found: "That isn't available anymore. It may have been removed.",
  unauthenticated: "Sign in to keep going.",
  forbidden: "Your role in this search can't do that.",
  stale_step: "This step changed. Reload before saving.",
  step_read_only: completionCopy.readOnly,
  generated_step_requires_removal: planCopy.generatedRemoval,
  intake_unreadable: planCopy.unreadable,
  date_ineligible: planCopy.dateIneligible,
  date_review_required: planCopy.dateReviewRequired,
  date_unresolved: planCopy.dateUnresolved,
  stale_proposal: planCopy.dateProposalStale,
  stale_review: planCopy.reviewStale,
  illegal_transition: "That request already changed. Refresh to see where it stands.",
  immutable: "This request can't be edited anymore.",
  invalid_url: "That doesn't look like a link. Copy the full address from your browser and paste it again.",
  https_required: "Use the full link, starting with https://.",
  host_not_allowed: "Realti can't use links from that site.",
  photo_type: "Use a JPEG, PNG, or WebP photo.",
  photo_too_large: `That photo is over ${maxPhotoBytes / 1_000_000} MB. Choose a smaller one.`,
  photo_cap: "This home has as many photos as it can hold. Remove one to add another.",
  invite_revoked: "This invite was canceled. Ask the buyer to send a new one.",
  invite_rate: "You've sent a lot of invites in a short time. Try again later.",
  already_member: "They're already in this search.",
  role_cap: "This search already has as many people in that role as it allows.",
  deal_open_exists: "This Plan already has a purchase under contract. Close or terminate it before starting another.",
  offer_open_exists: "This home already has an open offer request. Withdraw it before starting another.",
  remove_failed: "Couldn't remove this home. Nothing was removed.",
  offer_history_exists: "This home stays because a request was already sent for it.",
  criterion_cap: "The brief can't hold more rules. Remove one to add another.",
  comment_rate: "You've posted a lot of comments in a short time. Try again in a few minutes.",
  duplicate_home: "This home is already saved. Open it from your list.",
  home_cap: `This search holds ${homeCap} homes, the most it can. Remove one to add another.`,
  invite_expired: "This invite has expired. Ask the person who invited you to send a new one.",
  invite_email_mismatch:
    "This invite went to a different email. Sign out, then sign in with the email the invite was sent to.",
  search_cap: "You own 5 searches, the most one person can own. Rename one you no longer use.",
  reauth_required: dataRightsCopy.errors.reauth_required,
  confirmation_mismatch: dataRightsCopy.errors.confirmation_mismatch,
  deletion_disabled: dataRightsCopy.errors.deletion_disabled,
  undone: "This deletion was cancelled. Start again if you still want to delete this search.",
  deletion_too_late: dataRightsCopy.errors.deletion_too_late,
  code_invalid: "That code isn't right. Check the email and try again.",
  code_expired: "That code expired. Send a new email.",
  passkey_unknown: "That passkey isn't set up for Realti here. Email yourself a sign-in link instead.",
  passkey_failed: "Your passkey didn't work. Try again, or email yourself a sign-in link.",
  no_access: "This email doesn't have access yet. Ask someone in your search to invite you.",
};

export function isErrorCode(code: string): code is ErrorCode {
  return (errorCodes as readonly string[]).includes(code);
}

export function errorMessage(code: string | null | undefined, retryAfter?: number): string {
  if (!code || !isErrorCode(code)) return fallbackErrorMessage;
  const seconds = Number.isFinite(retryAfter) && retryAfter! > 0 ? retryAfter! : 60;
  if (code === "auth_rate") return signInCopy.authRate(seconds);
  if (code === "email_rate") return signInCopy.emailRate(seconds);
  if (code === "listing_read_rate") return listingLimitMessage({ code, retryAfter: seconds });
  return messages[code] || fallbackErrorMessage;
}

// Codes that report success, not a problem. Screens give them their own copy. already_member
// is both: a success when accepting an invite, and an error when inviting someone.
export const successCodes = ["check_email", "already_member"] as const;

export type SuccessCode = (typeof successCodes)[number];

// Every `code` the command layer can return. The modules are imported as types only, so this
// file stays safe for client code. A new lib module that returns codes belongs in this list.
type ResultOf<F> = F extends (...args: never[]) => infer R ? Awaited<R> : never;
type CodeOf<T> = T extends { code: infer C } ? C : never;
type ModuleCodes<M> = { [K in keyof M]: CodeOf<ResultOf<M[K]>> }[keyof M];

export type CommandCode =
  | ModuleCodes<typeof accountDevices>
  | ModuleCodes<typeof accountPasskeys>
  | ModuleCodes<typeof auth>
  | ModuleCodes<typeof authz>
  | ModuleCodes<typeof briefCommands>
  | ModuleCodes<typeof criteriaCommands>
  | ModuleCodes<typeof collaborate>
  | ModuleCodes<typeof homeCommands>
  | ModuleCodes<typeof importList>
  | ModuleCodes<typeof invites>
  | ModuleCodes<typeof parseUrl>
  | ModuleCodes<typeof readListing>
  | ModuleCodes<typeof members>
  | ModuleCodes<typeof offersRead>
  | ModuleCodes<typeof offerTransitions>
  | ModuleCodes<typeof photos>
  | ModuleCodes<typeof createSearch>
  | ModuleCodes<typeof dealCommands>
  | ModuleCodes<typeof stepCommands>
  | ModuleCodes<typeof documentCommands>
  | ModuleCodes<typeof planDates>
  | ModuleCodes<typeof planReview>
  | ModuleCodes<typeof searchDeletion>;

// true when every code in C has a message or is a success code; otherwise names the rest.
export type CodesCovered<C> = [Exclude<C, ErrorCode | SuccessCode>] extends [never]
  ? true
  : { unmapped: Exclude<C, ErrorCode | SuccessCode> };

// Stops `npm run typecheck`, naming the code, when a command returns a code that has neither a
// message above nor a place in successCodes. A widened `code: string` fails it too.
export const commandCodesCovered: CodesCovered<CommandCode> = true;
