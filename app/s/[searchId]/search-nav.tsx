"use client";

import { usePathname } from "next/navigation";

export function SearchNav({ searchId }: { searchId: string }) {
  const path = usePathname();
  const items = [
    {
      label: "Homes",
      href: `/s/${searchId}`,
      current: path === `/s/${searchId}` || path.startsWith(`/s/${searchId}/homes`),
    },
    { label: "Offers", href: `/s/${searchId}/offers`, current: path.startsWith(`/s/${searchId}/offers`) },
    { label: "Brief", href: `/s/${searchId}/criteria`, current: path.startsWith(`/s/${searchId}/criteria`) },
    { label: "Members", href: `/s/${searchId}/members`, current: path.startsWith(`/s/${searchId}/members`) },
  ];
  return (
    <nav className="-mx-4 sticky bottom-0 z-20 grid h-14 grid-cols-4 border-t border-line bg-floor">
      {items.map((item) => (
        <a
          key={item.label}
          className="inline-flex h-14 items-center justify-center"
          href={item.href}
          aria-current={item.current ? "page" : undefined}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );
}
