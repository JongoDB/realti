// docs/specs/home-list.md § Back to the list (RLT-192). Client-only, this tab only
// (sessionStorage): which list URL a home was opened from, so ← Back to homes can return to the
// same place. Holds only the app's own paths, never household data.
const key = "realti.backToList";
const listPath = /^\/s\/[0-9a-f-]{36}(?:\?[^#]*)?$/i;

export type BackEntry = { searchId: string; homeId: string; listUrl: string; open: boolean; documentId?: string };

// One per loaded document. Moving inside the app keeps it; a reload or a typed URL starts a new
// one, after which the list is no longer the page behind this one in history.
const documentId = typeof window === "undefined" ? "" : Math.random().toString(36).slice(2);

function read(): BackEntry | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) ?? "null") as BackEntry | null;
    return value && typeof value.listUrl === "string" && listPath.test(value.listUrl) ? value : null;
  } catch {
    return null;
  }
}
function write(entry: BackEntry) {
  try { window.sessionStorage.setItem(key, JSON.stringify(entry)); } catch { /* storage off: fall back to the plain link */ }
}

// Called by a card on the list when its home is opened in this tab.
export function rememberListOpen(searchId: string, homeId: string) {
  const listUrl = window.location.pathname + window.location.search;
  if (!listPath.test(listUrl) || !listUrl.startsWith(`/s/${searchId}`)) return;
  write({ searchId, homeId, listUrl, open: true, documentId });
}

// The list URL to link to: the remembered one for this search, else the plain list.
export function listHref(searchId: string): string {
  const entry = read();
  return entry && entry.searchId === searchId && entry.listUrl.startsWith(`/s/${searchId}`) ? entry.listUrl : `/s/${searchId}`;
}

// True only while the page directly behind this one in history is the list this home was opened from.
export function cameFromList(searchId: string, homeId: string): boolean {
  const entry = read();
  return !!entry && entry.open && entry.documentId === documentId && entry.searchId === searchId && entry.homeId === homeId;
}

// The home page went somewhere other than straight back (another page, a reload of another
// home): Back in history would no longer land on the list.
export function leftHome() {
  const entry = read();
  if (entry?.open) write({ ...entry, open: false });
}
