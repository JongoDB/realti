"use client";

import { usePathname } from "next/navigation";
import { searchNavItems } from "@/lib/search-nav";

export function SearchNav({ searchId, offers = true }: { searchId: string; offers?: boolean }) {
  const path = usePathname();
  const items = searchNavItems(searchId, path, { offers });
  return (
    <nav className="dock" aria-label="Search">
      {items.map((item) => (
        <a key={item.key} href={item.href} aria-current={item.current ? "page" : undefined}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}
