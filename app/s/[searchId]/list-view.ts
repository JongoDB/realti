// What the homes list shows (docs/specs/ui-overhaul.md § Homes list): the pile chips, the sort,
// the search, and the Filters sheet, read from and written to the URL. Pure, so the server page
// and the client list share it.
import type { Role } from "@/lib/authz";
import type { ListPile } from "@/lib/copy/list";
import type { ListVoter, VoteValue } from "@/lib/homes/collaborate";
import type { HomeListItem } from "@/lib/homes/commands";
import { dollarsToCents, liveDollarsToCents, matchesHomeFilters, type HomeNarrowing } from "@/lib/homes/filter-list";
import { isHomeGroup } from "@/lib/homes/group-list";
import { defaultHomeSort, isHomeSort, sortHomes, type HomeSort } from "@/lib/homes/sort-list";

export const listPiles = ["all", "turn", "worth", "check", "ruled"] as const satisfies readonly ListPile[];

// The parts of a list row the list's filters, piles, and sort read.
export type ListHome = Pick<
  HomeListItem,
  | "id"
  | "addressLine"
  | "city"
  | "state"
  | "zip"
  | "status"
  | "propertyType"
  | "source"
  | "displayHost"
  | "beds"
  | "baths"
  | "priceCents"
  | "matchOverall"
  | "myVote"
  | "addedByUserId"
  | "addedByName"
  | "createdAt"
  | "pile"
  | "fit"
  | "voters"
>;

// The Filters sheet's controls, as the text they hold. "any" (or "") means the control is off.
export type ListFilters = {
  myVote: string;
  status: string;
  propertyType: string;
  site: string;
  addedBy: string;
  minBeds: string;
  minBaths: string;
  maxPrice: string;
  addedFrom: string;
  addedThrough: string;
};

export type ListState = {
  q: string;
  view: ListPile;
  sort: HomeSort;
  // A group-by from the Filters sheet ("city", "status", ...), or "" for one list.
  group: string;
  filters: ListFilters;
};

export const emptyFilters: ListFilters = {
  myVote: "any",
  status: "any",
  propertyType: "any",
  site: "any",
  addedBy: "any",
  minBeds: "",
  minBaths: "",
  maxPrice: "",
  addedFrom: "",
  addedThrough: "",
};

const choices: Record<"myVote" | "status" | "propertyType" | "site", ReadonlySet<string>> = {
  myVote: new Set(["yes", "maybe", "no", "unvoted"]),
  status: new Set(["active", "pending", "contingent", "sold", "off_market", "unsure", "not_entered"]),
  propertyType: new Set([
    "single_family",
    "condo",
    "townhouse",
    "multi_family",
    "manufactured",
    "land",
    "other",
    "not_entered",
  ]),
  site: new Set(["zillow", "redfin", "realtor", "other"]),
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const countPattern = /^\d+(\.\d+)?$/;

type Query = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function realDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isPile(value: string): value is ListPile {
  return (listPiles as readonly string[]).includes(value);
}

// Reads the list from the URL. A value the list can't use is dropped, so an old or hand-edited
// link still opens the list instead of an error.
export function parseListState(query: Query): ListState {
  const pick = (name: keyof typeof choices) => {
    const value = one(query[name]);
    return choices[name].has(value) ? value : "any";
  };
  const q = one(query.q).trim();
  const view = one(query.view);
  const sort = one(query.sort);
  const group = one(query.group);
  const addedBy = one(query.addedBy);
  const minBeds = one(query.minBeds).trim();
  const minBaths = one(query.minBaths).trim();
  const maxPrice = one(query.maxPrice).trim();
  const maxPriceCents = one(query.maxPriceCents).trim();
  const addedFrom = one(query.addedFrom);
  const addedThrough = one(query.addedThrough);
  return {
    q: q.length <= 200 ? q : "",
    view: isPile(view) ? view : "all",
    sort: isHomeSort(sort) ? sort : defaultHomeSort,
    group: group !== "pile" && isHomeGroup(group) ? group : "",
    filters: {
      myVote: pick("myVote"),
      status: pick("status"),
      propertyType: pick("propertyType"),
      site: pick("site"),
      addedBy: uuidPattern.test(addedBy) ? addedBy : "any",
      minBeds: countPattern.test(minBeds) ? minBeds : "",
      minBaths: countPattern.test(minBaths) ? minBaths : "",
      maxPrice:
        maxPrice && dollarsToCents(maxPrice) != null
          ? maxPrice
          : !maxPrice && /^\d+$/.test(maxPriceCents)
            ? String(Number(maxPriceCents) / 100)
            : "",
      addedFrom: realDate(addedFrom) ? addedFrom : "",
      addedThrough: realDate(addedThrough) ? addedThrough : "",
    },
  };
}

// The query string for a list, leaving out every default.
export function serializeListState(state: ListState) {
  const params = new URLSearchParams();
  const q = state.q.trim();
  if (q) params.set("q", q);
  if (state.view !== "all") params.set("view", state.view);
  if (state.sort !== defaultHomeSort) params.set("sort", state.sort);
  if (state.group) params.set("group", state.group);
  for (const [key, value] of Object.entries(state.filters) as [keyof ListFilters, string][]) {
    const text = value.trim();
    if (text && text !== "any") params.set(key, text);
  }
  return params.toString();
}

export function activeFilterCount(filters: ListFilters) {
  return Object.values(filters).filter((value) => value.trim() !== "" && value !== "any").length;
}

function number(raw: string) {
  const text = raw.trim();
  return countPattern.test(text) ? Number(text) : undefined;
}

function narrowing(state: Pick<ListState, "q" | "filters">): HomeNarrowing {
  const { filters } = state;
  return {
    q: state.q.trim() || undefined,
    myVote: filters.myVote,
    status: filters.status,
    propertyType: filters.propertyType,
    site: filters.site,
    addedBy: filters.addedBy,
    minBeds: number(filters.minBeds),
    minBaths: number(filters.minBaths),
    maxPriceCents: liveDollarsToCents(filters.maxPrice) ?? undefined,
    addedFrom: filters.addedFrom || undefined,
    addedThrough: filters.addedThrough || undefined,
  };
}

// Without a saved brief the piles are hidden, so only All and Your turn narrow.
function inPile(home: ListHome, pile: ListPile, briefActive: boolean) {
  if (pile === "all") return true;
  if (pile === "turn") return home.myVote == null;
  return briefActive && home.pile === pile;
}

// The homes the search and the filters leave, before a pile is picked.
export function narrowedHomes<T extends ListHome>(homes: readonly T[], state: Pick<ListState, "q" | "filters">) {
  const chosen = narrowing(state);
  return homes.filter((home) => matchesHomeFilters(home, chosen));
}

// The pile chip in effect: a brief pile with no brief to sort by falls back to All.
export function shownPile(view: ListPile, briefActive: boolean): ListPile {
  return briefActive || view === "all" || view === "turn" ? view : "all";
}

export function visibleHomes<T extends ListHome>(homes: readonly T[], state: ListState, briefActive: boolean): T[] {
  const pile = shownPile(state.view, briefActive);
  const shown = narrowedHomes(homes, state).filter((home) => inPile(home, pile, briefActive));
  return sortHomes(shown, state.sort);
}

// Each chip's count, over the homes the search and filters leave.
export function listCounts(homes: readonly ListHome[], state: Pick<ListState, "q" | "filters">, briefActive: boolean) {
  const narrowed = narrowedHomes(homes, state);
  return Object.fromEntries(
    listPiles.map((pile) => [pile, narrowed.filter((home) => inPile(home, pile, briefActive)).length]),
  ) as Record<ListPile, number>;
}

const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

function byRoleThenName(a: ListVoter, b: ListVoter) {
  return roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId);
}

export type Viewer = Omit<ListVoter, "vote">;

// The list after the viewer votes on one home, or clears their vote (null). Other homes keep
// their identity, so only the changed card re-renders.
export function withVote<T extends ListHome>(homes: readonly T[], homeId: string, viewer: Viewer, vote: VoteValue | null): T[] {
  return homes.map((home) => {
    if (home.id !== homeId) return home;
    const others = home.voters.filter((item) => item.userId !== viewer.userId);
    const voters = vote ? [...others, { ...viewer, vote }].sort(byRoleThenName) : others;
    return { ...home, myVote: vote, voters };
  });
}

// How many homes each member hasn't voted on yet.
export function toVoteCounts(homes: readonly Pick<ListHome, "voters">[], memberIds: readonly string[]) {
  return new Map(
    memberIds.map((userId) => [userId, homes.filter((home) => !home.voters.some((item) => item.userId === userId)).length]),
  );
}
