export const ownedSearchCap = 5;

export type SearchSwitcherRow = { searchId: string; name: string; role: string; owned: boolean };
export type SearchSwitcherData = { rows: SearchSwitcherRow[]; ownedCount: number };

export function redirectsHome(rows: readonly SearchSwitcherRow[]) {
  return rows.length === 1 && rows[0].owned;
}
