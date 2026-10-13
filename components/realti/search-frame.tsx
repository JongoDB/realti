"use client";

import { createContext, useContext, type ReactNode } from "react";

// The search layout provides this only when it draws the frame, that is, when the viewer is a
// member. Error and not-found pages inside a search read it to link back to that search's homes;
// without it (no membership) they fall back to "/".
const FramedSearchContext = createContext<string | null>(null);

export function FramedSearch({ searchId, children }: { searchId: string; children?: ReactNode }) {
  return <FramedSearchContext value={searchId}>{children}</FramedSearchContext>;
}

export function useFramedSearchId() {
  return useContext(FramedSearchContext);
}
