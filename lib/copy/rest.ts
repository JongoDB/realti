// Copy for the PR 8 screens (docs/specs/ui-overhaul.md § Offers, § People, § Sign in, check
// email, invite, switcher): Offers, People, Search settings, Sign in, the invite page, and "/".

// A person's first name for a sentence ("Waiting on Rae"). With no display name, the spec shows
// the email address (docs/specs/shared-search.md § Auth and invites, rule 15).
export function firstName(name: string | null | undefined, email: string): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed.split(/\s+/)[0] : email;
}

// "Bea", "Bea and Pat", "Bea, Pat, and Sam".
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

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

// Who a request waits on. The realtor reads their own requests as "you".
export type RealtorRef = { name: string; you: boolean };

const yourRealtor = "your realtor";

export function realtorRef(realtorFirstName: string | null, viewerIsRealtor: boolean): RealtorRef {
  if (viewerIsRealtor) return { name: "you", you: true };
  return { name: realtorFirstName ?? yourRealtor, you: false };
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
  contingencies: {
    inspection: "Inspection",
    financing: "Financing",
    appraisal: "Appraisal",
    saleOfCurrentHome: "Sale of current home",
  },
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
  confirmNote: (buyer: string) => `Confirming tells ${buyer} you saw it. Nothing is sent to the seller.`,
  withdrawDialog: {
    title: "Withdraw this request?",
    body: (realtor: RealtorRef) =>
      `${realtor.name === yourRealtor ? "Your realtor" : realtor.name} sees that you withdrew it. To change the terms, start a new request from the home.`,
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
  },
} as const;
