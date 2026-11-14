"use client";

import { ExternalLink, FolderOpen, Pencil, UserPlus } from "lucide-react";
import Link from "next/link";
import type { ReactElement } from "react";
import { TileMenu } from "@/components/realti/tile-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { tileCopy } from "@/lib/copy/tile-menus";
import { searchTileActions } from "@/lib/tile-actions";

export function SearchTileMenu({ children, searchId, name, role }: {
  children: ReactElement;
  searchId: string;
  name: string;
  role: string;
}) {
  const href = `/s/${searchId}`;
  return (
    <TileMenu
      label={tileCopy.more(name)}
      triggerClassName="absolute top-[3px] right-[3px]"
      items={searchTileActions(role).map((action) => {
        switch (action) {
          case "open": return (
            <DropdownMenuItem key={action} asChild className="h-11">
              <Link href={href}><FolderOpen aria-hidden="true" />{tileCopy.open}</Link>
            </DropdownMenuItem>
          );
          case "open-new-tab": return (
            <DropdownMenuItem key={action} asChild className="h-11">
              <a href={href} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{tileCopy.openNewTab}</a>
            </DropdownMenuItem>
          );
          case "rename": return (
            <DropdownMenuItem key={action} asChild className="h-11">
              <Link href={`${href}/settings`}><Pencil aria-hidden="true" />{tileCopy.rename}</Link>
            </DropdownMenuItem>
          );
          case "invite": return (
            <DropdownMenuItem key={action} asChild className="h-11">
              <Link href={`${href}/members?invite=partner`}><UserPlus aria-hidden="true" />{tileCopy.invite}</Link>
            </DropdownMenuItem>
          );
        }
      })}
    >
      {children}
    </TileMenu>
  );
}
