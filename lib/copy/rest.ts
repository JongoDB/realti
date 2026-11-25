// Copy for the PR 8 screens (docs/specs/ui-overhaul.md § Offers, § People, § Sign in, check
// email, invite, switcher): Offers, People, Search settings, Sign in, the invite page, and "/".
import { searchRoleLabel } from "../roles";
import { listNames } from "../names";
import { sentenceStart } from "./detail";

const zone = "America/New_York";

// "Oct 11", or "Oct 11, 2025" outside the current year. Dates read in the household's time zone,
// as the homes list's group dates do (lib/homes/group-list.ts).
export function shortDate(value: string | Date, now: Date = new Date()): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const year = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric" }).format(d);
  const sameYear = year(date) === year(now);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

// Who a request waits on: the realtor's name (realtorName in lib/names.ts), or "your buyer's agent"
// when the search has none. The realtor reads their own requests as "you".
export type RealtorRef = { name: string; you: boolean };

export function realtorRef(realtor: string, viewerIsRealtor: boolean): RealtorRef {
  return viewerIsRealtor ? { name: "you", you: true } : { name: realtor, you: false };
}

export const offersCopy = {
  title: "Offers",
  subtitle: (realtor: RealtorRef) =>
    `Requests for ${realtor.name} to write an offer. Realti never sends anything to a seller.`,
  status: {
    draft: "Draft",
    sent: (realtor: RealtorRef) => `Waiting on ${realtor.name}`,
    acknowledged: (who: string) => `Confirmed by ${who}`,
    withdrawn: "Withdrawn",
  },
  listedAt: (price: string) => `Listed at ${price}`,
  noListPrice: "No list price",
  yourPrice: "your price",
  // The realtor reads the buyer's price as requested, as the home page does.
  requestedPrice: "requested price",
  contingencies: {
    inspection: "Inspection",
    financing: "Financing",
    appraisal: "Appraisal",
    saleOfCurrentHome: "Sale of current home",
  },
  contingenciesLabel: "Contingencies",
  noContingencies: "No contingencies",
  progress: "Request progress",
  steps: {
    saved: "Saved",
    sent: (realtor: RealtorRef) => `Sent to ${realtor.name}`,
    confirms: (realtor: RealtorRef) => (realtor.you ? "You confirm" : `${realtor.name} confirms`),
    withdrawn: "Withdrawn",
  },
  notYet: "Not yet",
  draftNote: (names: readonly string[]) => `Only ${listNames(names)} can see a draft.`,
  message: (name: string) => `Message ${name}`,
  send: (realtor: RealtorRef) => `Send to ${realtor.name}`,
  edit: "Edit",
  withdraw: "Withdraw",
  confirm: "Confirm",
  // Send waits for a realtor to send to.
  inviteBeforeSending: "Invite a buyer's agent before sending.",
  confirmNote: (buyer: string) => `Confirming tells ${buyer} you saw it. Nothing is sent to the seller.`,
  withdrawDialog: {
    title: "Withdraw this request?",
    body: (realtor: RealtorRef) =>
      `${sentenceStart(realtor.name)} sees that you withdrew it. To change the terms, start a new request from the home.`,
    confirm: "Withdraw",
  },
  toast: {
    sent: (realtor: RealtorRef) => `Sent to ${realtor.name}`,
    withdrawn: "Request withdrawn",
    confirmed: "Confirmed",
    saved: "Draft saved",
    deleted: "Draft deleted",
    emailFailed: "The in-app request is saved and the email did not send.",
  },
  draftSheet: {
    title: "Edit draft",
    // The offer disclaimer from the spec's copy table.
    disclaimer: (realtor: RealtorRef) =>
      `An offer request goes to ${realtor.name} only. It is not an offer, and nothing is sent to the seller.`,
    price: "Your price",
    contingencies: "Contingencies",
    other: "Other contingency",
    otherPlaceholder: "Optional",
    note: (realtor: RealtorRef) => `Note for ${realtor.name}`,
    save: "Save draft",
    delete: "Delete draft",
    deleteTitle: "Delete this draft?",
    deleteBody: "The price, contingencies, and note are deleted. The home stays.",
    keep: "Keep it",
  },
  empty: {
    title: "No offer requests yet",
    household: (realtor: RealtorRef) => `Open a home and choose Ask ${realtor.name} to write an offer.`,
    realtor: (buyer: string) => `When ${buyer} asks you to write an offer, it shows up here.`,
    toHomes: "Go to homes",
    // No realtor in the search: the buyer invites one; anyone else is told who can.
    noRealtor: "Invite your buyer's agent to send offer requests.",
    noRealtorOther: (buyer: string) => `${buyer} can invite your buyer's agent from People.`,
    inviteRealtor: "Invite buyer's agent",
  },
} as const;

export type InviteRole = "partner" | "family" | "realtor";

// A role's label, as lib/members.ts roleLabel has it, for client components (that module reads the
// database, so it stays on the server).
export const roleNames = {
  buyer: "Buyer",
  partner: "Partner",
  family: "Family/friend",
  realtor: searchRoleLabel("realtor"),
} as const;

// The invite roles in the menu's order (docs/specs/family-role.md: Partner, Family/friend, Realtor).
export const inviteRoles: readonly InviteRole[] = ["partner", "family", "realtor"];

export const peopleCopy = {
  title: "People",
  subtitle: (count: number, searchName: string) =>
    `${count === 1 ? "1 person" : `${count} people`} in ${searchName}.`,
  invite: "Invite",
  members: "In this search",
  you: "(you)",
  more: (name: string) => `More for ${name}`,
  adminOnly: (buyer: string) => `Only ${buyer} can invite or remove people.`,
  remove: "Remove from search",
  removeTitle: (name: string) => `Remove ${name}?`,
  removeBody: (name: string, searchName: string) =>
    `${name} loses access to ${searchName} right away. Their votes and comments stay.`,
  removeConfirm: "Remove",
  removed: (name: string) => `${name} removed`,
  pending: "Invited",
  pendingLine: (role: string, expires: string) => `${role} · Expires ${expires}`,
  notDelivered: "Invite email didn't send",
  resend: "Resend",
  resendInvite: "Resend invite",
  cancelInvite: "Cancel invite",
  cancelTitle: (email: string) => `Cancel the invite to ${email}?`,
  cancelBody: "The link in their email stops working.",
  keep: "Keep it",
  canceled: "Invite canceled",
  sent: (email: string) => `Invite sent to ${email}`,
  sendFailed: (email: string) => `The invite is saved, but the email to ${email} didn't send.`,
  sheet: {
    title: "Invite someone",
    description: (searchName: string) => `They get an email with a link to join ${searchName}.`,
    email: "Email",
    emailPlaceholder: "name@example.com",
    role: "Role",
    send: "Send invite",
  },
  // What each role can see, for the buyer choosing one (docs/specs/shared-search.md § Roles and
  // docs/specs/family-role.md).
  roleDescriptions: {
    partner: "Sees everything you see, including household notes and offer drafts.",
    family: "Sees homes, votes, and comments. Not household notes or offers.",
    realtor: "Sees homes, votes, comments, and the requests you send. Not household notes.",
  } satisfies Record<InviteRole, string>,
  // A row that sends the viewer to /account to set their name (docs/specs/sign-in-and-account.md
  // § People).
  profile: {
    title: "Your profile",
    // "Your name: <name>", with the name set in bold.
    yourName: "Your name:",
    change: "Change",
    nudge: "Add your name so people see it instead of your email.",
    addName: "Add your name",
  },
} as const;

const minuteMs = 60_000;

// "Active now" under 5 minutes; then "Active 12 minutes ago", "Active 3 hours ago" the same day,
// "Active yesterday", and "Active Oct 9" before that. Days read in the household's time zone.
function activity(lastActiveAt: Date, now: Date) {
  const minutes = Math.floor((now.getTime() - lastActiveAt.getTime()) / minuteMs);
  if (minutes < 5) return "Active now";
  if (minutes < 60) return `Active ${minutes} minutes ago`;
  const day = shortDate(lastActiveAt, now);
  if (day === shortDate(now, now)) {
    const hours = Math.floor(minutes / 60);
    return `Active ${hours === 1 ? "1 hour" : `${hours} hours`} ago`;
  }
  if (day === shortDate(new Date(now.getTime() - 24 * 60 * minuteMs), now)) return "Active yesterday";
  return `Active ${day}`;
}

// The Account page (docs/specs/sign-in-and-account.md § Account page).
export const accountCopy = {
  title: "Account",
  appVersion: (version: string, build: string) => `iPhone app ${version} (build ${build})`,
  version: (version: string, commit: string) => `Realti ${version}${commit ? ` · ${commit}` : ""}`,
  profile: {
    title: "Profile",
    label: "Display name",
    helper: "Everyone in your searches sees this name. Leave it blank to show your email.",
    save: "Save name",
    saved: "Name saved",
    email: "Email",
  },
  // Passkeys (docs/specs/sign-in-and-account.md § Account page › Passkeys).
  passkeys: {
    title: "Passkeys",
    helper: "Sign in with your face, fingerprint, or screen lock. Removing one here doesn't delete it from your device.",
    // A passkey with no name and an authenticator Better Auth can't name.
    unnamed: "Passkey",
    added: (date: string) => `Added ${date}`,
    synced: "Syncs across your devices",
    more: (label: string) => `More for ${label}`,
    rename: "Rename",
    renameTitle: "Rename passkey",
    nameLabel: "Name",
    save: "Save",
    renamed: "Passkey renamed",
    remove: "Remove",
    removeTitle: "Remove this passkey?",
    removeBody: "You can still sign in with an email link.",
    removed: "Passkey removed",
    empty: "No passkeys yet.",
    add: "Add a passkey",
    addedToast: "Passkey added",
    unsupported: "This browser can't create passkeys.",
    confirmTitle: "Confirm it's you",
    confirmBody: "We'll email you a code first.",
    sendCode: "Email me a code",
  },
  // The sheet offering a passkey after an email sign-in (docs/specs/sign-in-and-account.md
  // § Passkey offer).
  offer: {
    title: "Sign in faster next time",
    body: "Use your face, fingerprint, or screen lock instead of waiting for an email.",
    setUp: "Set up a passkey",
    notNow: "Not now",
    added: "Passkey added",
    failed: "Couldn't add a passkey. Try again from your Account page.",
  },
  devices: {
    title: "Devices",
    thisDevice: "This device",
    activity,
    signOut: "Sign out",
    signOutOthers: "Sign out of all other devices",
    signedOut: (label: string) => `Signed out of ${label}`,
    signedOutOthers: (count: number) => `Signed out of ${count === 1 ? "1 device" : `${count} devices`}`,
  },
} as const;

export const settingsCopy = {
  title: "Search settings",
  subtitle: "Settings for everyone in this search.",
  nameTitle: "Search name",
  helper: "Everyone in the search sees this name.",
  save: "Rename search",
  saved: "Search renamed",
  readOnly: (buyer: string) => `Only ${buyer} can rename this search.`,
} as const;

// Better Auth's ?error= codes for a magic link that is expired, already used, or unknown. It
// reports all three as INVALID_TOKEN (better-auth/plugins/magic-link, verify); EXPIRED_TOKEN is
// what older versions sent for an expired one.
const expiredLinkErrors = new Set(["INVALID_TOKEN", "EXPIRED_TOKEN"]);

const linkErrors = {
  expired: "That link expired. Send a new one.",
  failed: "That link didn't work. Send a new one.",
} as const;

function retryMinutes(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export const signInCopy = {
  authRate: (retryAfter: number) => `Too many sign-in attempts. Try again in ${retryMinutes(retryAfter)}.`,
  emailRate: (retryAfter: number) => `You’ve requested five sign-in emails in an hour. Use the latest email or try again in ${retryMinutes(retryAfter)}.`,
  limitUnavailable: "We couldn’t check the limit. Try again in a few minutes.",
  rateBack: "Back to sign in",
  title: "Sign in to Realti",
  lede: "We'll email you a link and a code. There's no password.",
  email: "Email",
  emailPlaceholder: "you@example.com",
  submit: "Email me a sign-in link",
  checkTitle: "Check your email",
  checkBody: (email: string) => `We sent a sign-in link and a code to ${email}.`,
  checkHint: "Both work for 15 minutes. Use the newest email.",
  differentEmail: "Use a different email",
  // The 6-digit code from the same email (docs/specs/sign-in-and-account.md § Check your email).
  code: "Code",
  codeSubmit: "Sign in",
  sendNew: "Send a new email",
  sentNew: "Sent a new email",
  // Under the email form, when the browser can use passkeys (docs/specs/sign-in-and-account.md
  // § Sign in).
  or: "or",
  passkey: "Sign in with a passkey",
  ...linkErrors,
  // The sign-in message for Better Auth's ?error=, or null when there is none.
  linkError: (code: string | null | undefined) =>
    !code ? null : expiredLinkErrors.has(code) ? linkErrors.expired : linkErrors.failed,
  art: {
    title: "Decide on a home together",
    body: "Save listings from any site, vote as a household, and ask your buyer's agent when you're ready.",
  },
} as const;

// "a partner", "a family/friend", "a realtor": the role inside a sentence.
function roleInSentence(role: InviteRole) {
  return `a ${roleNames[role].toLowerCase()}`;
}

export const inviteCopy = {
  invitedBy: (name: string, role: InviteRole) => `${name} invited you to join as ${roleInSentence(role)}.`,
  // What the role will see, told to the person invited. The inviter is the buyer.
  roleDescriptions: {
    partner: (buyer: string) => `You'll see everything ${buyer} sees, including household notes and offer drafts.`,
    family: () => "You'll see the homes, votes, and comments. Household notes and offer requests stay with the household.",
    realtor: (buyer: string) => `You'll see the homes, votes, comments, and the offer requests ${buyer} sends you.`,
  } satisfies Record<InviteRole, (buyer: string) => string>,
  invitedEmail: "Invited email",
  sendLink: "Email me a sign-in link",
  signInHint: "Sign in with this email to accept.",
  expires: (date: string) => `This invite expires ${date}.`,
  accept: "Accept",
  signedInAs: (email: string) => `Signed in as ${email}`,
  sentBody: (email: string) => `We sent a sign-in link and a code to ${email}.`,
  sentHint: "Open it on any device to accept the invite.",
  sendAgain: "Send another link",
  mismatch: {
    title: "This invite is for a different email",
    body: (invited: string, current: string) => `It was sent to ${invited}. You're signed in as ${current}.`,
    hint: "Sign out, then sign in with the invited email to accept.",
    signOut: "Sign out",
  },
  revoked: {
    title: "This invite isn't active anymore",
    body: "It was canceled, or a newer invite replaced it. Ask the person who invited you to send a new one.",
  },
  expired: {
    title: "This invite expired",
    body: "Invites last 14 days. Ask the person who invited you to send a new one.",
  },
  toSearches: "Go to your searches",
  signIn: "Sign in",
} as const;

export const switcherCopy = {
  title: "Your searches",
  titleNew: "Start a search",
  subtitle: "Open a search to see its homes.",
  subtitleNew: "Name it for where you're looking. You can invite your household and buyer's agent next.",
  homes: (count: number) => (count === 0 ? "No homes yet" : count === 1 ? "1 home" : `${count} homes`),
  meta: (role: string, homes: string) => `${role} · ${homes}`,
  waiting: (count: number, realtor: RealtorRef) => `${count} waiting on ${realtor.name}`,
  create: {
    title: "Start your own search",
    helper: "Name it for where you're looking.",
    label: "Search name",
    placeholder: "Lake Norman",
    submit: "Create search",
  },
} as const;
