"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AccountUser } from "@/components/realti/account-menu";
import type { PeopleAvatar } from "@/components/realti/app-header";

// What the phone header and tab bar are drawn from (components/realti/search-chrome.tsx).
export type PhoneChrome = { user: AccountUser; allSearches: boolean; offers: boolean; offersBadge?: number; people: readonly PeopleAvatar[] };

type FramedSearchValue = {
  searchId: string;
  // Set when the layout's chrome left out the phone header and tab bar for this path (a sub-page),
  // so a page standing in for it, such as not found or an error, can draw them itself.
  hiddenPhoneChrome: PhoneChrome | null;
};

// The search layout provides this only when it draws the frame, that is, when the viewer is a
// member. Error and not-found pages inside a search read it to link back to that search's homes;
// without it (no membership) they fall back to "/".
const FramedSearchContext = createContext<FramedSearchValue | null>(null);

export function FramedSearch({
  searchId,
  hiddenPhoneChrome = null,
  children,
}: {
  searchId: string;
  hiddenPhoneChrome?: PhoneChrome | null;
  children?: ReactNode;
}) {
  return <FramedSearchContext value={{ searchId, hiddenPhoneChrome }}>{children}</FramedSearchContext>;
}

export function useFramedSearchId() {
  return useContext(FramedSearchContext)?.searchId ?? null;
}

export function useHiddenPhoneChrome() {
  return useContext(FramedSearchContext)?.hiddenPhoneChrome ?? null;
}
