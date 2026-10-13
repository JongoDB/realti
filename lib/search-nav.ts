export type NavKey = "homes" | "offers" | "add" | "brief" | "people";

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
      label: "Homes",
      href: base,
      current: path === base || (at(`${base}/homes`) && path !== add),
    },
    {
      key: "offers",
      label: "Offers",
      href: `${base}/offers`,
      current: at(`${base}/offers`),
      ...(options.offersBadge && options.offersBadge > 0 ? { badge: options.offersBadge } : {}),
    },
    { key: "add", label: "Add home", href: add, current: path === add },
    { key: "brief", label: "Brief", href: `${base}/criteria`, current: at(`${base}/criteria`) },
    { key: "people", label: "People", href: `${base}/members`, current: at(`${base}/members`) },
  ];
  return options.offers ? items : items.filter((item) => item.key !== "offers");
}
