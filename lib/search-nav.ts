import { frameCopy } from "./copy";

export type NavKey = "homes" | "offers" | "add" | "brief" | "people";

// Home detail, Add home, and Edit facts bring their own back or close control and bottom bar, so on
// phone the frame drops its header and tab bar there (docs/specs/ui-overhaul.md § App frame).
export type SubPageKind = "detail" | "new" | "edit";

// Each kind is listed once its rebuilt page ships its own back or close control: "detail" in PR 5,
// "new" and "edit" in PR 6. A kind left off keeps the phone frame.
export const rebuiltSubPages: readonly SubPageKind[] = ["detail", "new", "edit"];

function subPageKind(searchId: string, path: string): SubPageKind | null {
  const base = `/s/${searchId}/homes/`;
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed.startsWith(base)) return null;
  const [home, page, ...rest] = trimmed.slice(base.length).split("/");
  if (!home || rest.length > 0) return null;
  if (page === undefined) return home === "new" ? "new" : "detail";
  return page === "edit" && home !== "new" ? "edit" : null;
}

export function isSubPage(searchId: string, path: string, rebuilt: readonly SubPageKind[] = rebuiltSubPages) {
  const kind = subPageKind(searchId, path);
  return kind !== null && rebuilt.includes(kind);
}

// People with the invite sheet open on Realtor (app/s/[searchId]/members/page.tsx reads ?invite=).
export function inviteRealtorHref(searchId: string) {
  return `/s/${searchId}/members?invite=realtor`;
}

export type NavItem = {
  key: NavKey;
  label: string;
  href: string;
  current: boolean;
  badge?: number;
};

export function searchNavItems(
  searchId: string,
  path: string,
  options: { offers: boolean; offersBadge?: number },
): NavItem[] {
  const base = `/s/${searchId}`;
  const add = `${base}/homes/new`;
  const at = (href: string) => path === href || path.startsWith(`${href}/`);
  const items: NavItem[] = [
    {
      key: "homes",
      label: frameCopy.tabs.homes,
      href: base,
      current: path === base || (at(`${base}/homes`) && path !== add),
    },
    {
      key: "offers",
      label: frameCopy.tabs.offers,
      href: `${base}/offers`,
      current: at(`${base}/offers`),
      ...(options.offersBadge && options.offersBadge > 0 ? { badge: options.offersBadge } : {}),
    },
    { key: "add", label: frameCopy.tabs.add, href: add, current: path === add },
    { key: "brief", label: frameCopy.tabs.brief, href: `${base}/criteria`, current: at(`${base}/criteria`) },
    { key: "people", label: frameCopy.tabs.people, href: `${base}/members`, current: at(`${base}/members`) },
  ];
  return options.offers ? items : items.filter((item) => item.key !== "offers");
}
