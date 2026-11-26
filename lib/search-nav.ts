import { frameCopy } from "./copy";

export type NavKey = "homes" | "offers" | "add" | "plan" | "brief" | "people";

// Home detail, Add home, Edit facts and Plan Step detail bring their own back or close control, so on
// phone the frame drops its header and tab bar there (docs/specs/ui-overhaul.md § App frame).
export type SubPageKind = "detail" | "new" | "edit" | "step";

// Each kind is listed once its rebuilt page ships its own back or close control: "detail" in PR 5,
// "new" and "edit" in PR 6, and Plan Step detail in RLT-45c. A kind left off keeps the phone frame.
export const rebuiltSubPages: readonly SubPageKind[] = ["detail", "new", "edit", "step"];

function subPageKind(searchId: string, path: string): SubPageKind | null {
  const base = `/s/${searchId}/homes/`;
  const trimmed = path.replace(/\/+$/, "");
  const steps = `/s/${searchId}/plan/steps/`;
  if (trimmed.startsWith(steps)) {
    const stepId = trimmed.slice(steps.length);
    return stepId && !stepId.includes("/") ? "step" : null;
  }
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
  options: { offers: boolean; offersBadge?: number; surface?: "phone" | "desktop" },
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
    { key: "plan", label: frameCopy.tabs.plan, href: `${base}/plan`, current: at(`${base}/plan`) },
    { key: "brief", label: frameCopy.tabs.brief, href: `${base}/criteria`, current: at(`${base}/criteria`) },
    { key: "people", label: frameCopy.tabs.people, href: `${base}/members`, current: at(`${base}/members`) },
  ];
  // Search roles with Offers are buyer, partner and active realtor; family gets neither.
  return items.filter((item) =>
    (options.offers || (item.key !== "offers" && item.key !== "plan")) &&
    (options.surface === "desktop" || item.key !== "people"),
  );
}
