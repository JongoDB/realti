export function searchNavItems(searchId: string, path: string, offers: boolean) {
  const items = [
    {
      label: "Homes",
      href: `/s/${searchId}`,
      current: path === `/s/${searchId}` || path.startsWith(`/s/${searchId}/homes`),
    },
    {
      label: "Offers",
      href: `/s/${searchId}/offers`,
      current: path.startsWith(`/s/${searchId}/offers`),
    },
    {
      label: "Brief",
      href: `/s/${searchId}/criteria`,
      current: path.startsWith(`/s/${searchId}/criteria`),
    },
    {
      label: "Members",
      href: `/s/${searchId}/members`,
      current: path.startsWith(`/s/${searchId}/members`),
    },
  ];
  return offers ? items : items.filter((item) => item.label !== "Offers");
}
