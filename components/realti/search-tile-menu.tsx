"use client";

import { ExternalLink, FolderOpen, LogOut, Pencil, Trash2, UserPlus } from "lucide-react";
import Link from "next/link";
import { Fragment, useRef, useState, type ReactElement } from "react";
import { LeaveSearch } from "@/app/s/[searchId]/settings/leave-search";
import { TileMenu } from "@/components/realti/tile-menu";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { leaveSearchCopy } from "@/lib/copy/search-management";
import { dataRightsCopy } from "@/lib/copy/data-rights";
import { tileCopy } from "@/lib/copy/tile-menus";
import { searchTileActions } from "@/lib/tile-actions";

export function SearchTileMenu({ children, searchId, name, role, buyer, onDeal, scheduled = false, canDelete = false }: {
  children: ReactElement;
  searchId: string;
  name: string;
  role: string;
  buyer: string;
  onDeal: boolean;
  scheduled?: boolean;
  canDelete?: boolean;
}) {
  const href = `/s/${searchId}`;
  const [leaving, setLeaving] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const actions = searchTileActions(role, { scheduled, canDelete });
  if (!actions.length) return children;
  return (
    <>
      <TileMenu
        label={tileCopy.more(name)}
        moreRef={more}
        restoreFocus={!leaving}
        triggerClassName="absolute top-[3px] right-[3px]"
        items={actions.map((action) => {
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
            case "delete": return (
              <Fragment key={action}>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild className="h-11 text-no-text data-[highlighted]:bg-no-tint">
                  <Link href={`${href}/settings#delete-search`}><Trash2 aria-hidden="true" />{dataRightsCopy.deleteSearch}</Link>
                </DropdownMenuItem>
              </Fragment>
            );
            case "leave": return (
              <Fragment key={action}>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="h-11 text-no-text data-[highlighted]:bg-no-tint" onSelect={() => setLeaving(true)}>
                  <LogOut aria-hidden="true" />{leaveSearchCopy.confirm}
                </DropdownMenuItem>
              </Fragment>
            );
          }
        })}
      >
        {children}
      </TileMenu>
      {actions.includes("leave") ? (
        <LeaveSearch
          searchId={searchId}
          searchName={name}
          buyer={buyer}
          onDeal={onDeal}
          open={leaving}
          onOpenChange={(next) => {
            setLeaving(next);
            if (!next) window.setTimeout(() => more.current?.focus(), 0);
          }}
        />
      ) : null}
    </>
  );
}
