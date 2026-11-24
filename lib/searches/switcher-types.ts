export const ownedSearchCap = 5;

export type SearchSwitcherRow = { searchId: string; name: string; role: string; owned: boolean; deletionRequestId?: string | null };
export type SearchSwitcherData = { rows: SearchSwitcherRow[]; ownedCount: number; deletionEnabled?: boolean };

export function redirectsHome(rows: readonly SearchSwitcherRow[]) {
  return rows.length === 1 && rows[0].owned && !rows[0].deletionRequestId;
}
