import type { Fit } from "../brief/score";

// The homes list sort (docs/specs/ui-overhaul.md § Homes list), kept in the URL as ?sort=.
export const homeSorts = ["fit", "new", "price-asc", "price-desc"] as const;

export type HomeSort = (typeof homeSorts)[number];

export const defaultHomeSort: HomeSort = "fit";

export function isHomeSort(value: unknown): value is HomeSort {
  return typeof value === "string" && (homeSorts as readonly string[]).includes(value);
}

export type SortableHome = { fit: Fit | null; priceCents: number | null; createdAt: string };

// createdAt is an ISO timestamp, so the later string is the newer home.
function newestFirst(a: SortableHome, b: SortableHome) {
  return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
}

// Fewest failed rules, then most passed, then fewest unknown. Homes with no fit go last.
function bestFit(a: SortableHome, b: SortableHome) {
  if (!a.fit || !b.fit) return (a.fit ? 0 : 1) - (b.fit ? 0 : 1);
  return a.fit.fail - b.fit.fail || b.fit.pass - a.fit.pass || a.fit.unknown - b.fit.unknown;
}

// Homes with no price go last whichever way the prices run.
function byPrice(direction: 1 | -1) {
  return (a: SortableHome, b: SortableHome) => {
    if (a.priceCents == null || b.priceCents == null) {
      return (a.priceCents == null ? 1 : 0) - (b.priceCents == null ? 1 : 0);
    }
    return (a.priceCents - b.priceCents) * direction;
  };
}

const orders: Record<HomeSort, (a: SortableHome, b: SortableHome) => number> = {
  fit: bestFit,
  new: () => 0,
  "price-asc": byPrice(1),
  "price-desc": byPrice(-1),
};

// A sorted copy. Ties fall back to newest first, then to the input order.
export function sortHomes<T extends SortableHome>(homes: readonly T[], sort: HomeSort): T[] {
  const order = orders[sort];
  return [...homes].sort((a, b) => order(a, b) || newestFirst(a, b));
}
