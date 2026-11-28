"use client";

import { Bell, CircleUser, LayoutGrid, Loader2, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { signOutAction } from "@/app/actions/session";
import { Avatar } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { frameCopy } from "@/lib/copy";
import { personName } from "@/lib/names";
import { cn } from "@/lib/utils";
import { digestCopy } from "@/lib/copy/notifications";
import { accountCopy } from "@/lib/copy/rest";
import { appCommit, appVersion } from "@/lib/version";

export type AccountUser = { id: string; name?: string | null; email: string };

// Menu rows are 44px tall so every one is a full touch target on phone.
const row = "h-11";
const edge = 8;

// The space the phone tab bar takes at the bottom of the viewport, so the menu ends above it
// (docs/specs/visible-version.md). The bar is fixed, and hidden on desktop, in the iPhone app and
// while selecting homes; then the menu only keeps clear of the viewport edge.
function bottomPadding() {
  if (typeof document === "undefined") return edge;
  const bar = document.querySelector<HTMLElement>('[data-slot="tab-bar"]');
  if (!bar || getComputedStyle(bar).display === "none") return edge;
  const { top, height } = bar.getBoundingClientRect();
  return height ? Math.max(edge, Math.ceil(window.innerHeight - top) + edge) : edge;
}

// Radix mounts the content only while the menu is open, so this measures at each open, then again
// whenever the window or the tab bar changes size while it stays open (the bar appears below lg).
function MenuContent(props: Omit<ComponentProps<typeof DropdownMenuContent>, "collisionPadding">) {
  const [bottom, setBottom] = useState(bottomPadding);
  useEffect(() => {
    const measure = () => setBottom(bottomPadding());
    window.addEventListener("resize", measure);
    const bar = document.querySelector('[data-slot="tab-bar"]');
    const observer = bar && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (bar) observer?.observe(bar);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, []);
  return <DropdownMenuContent collisionPadding={{ top: edge, right: edge, left: edge, bottom }} {...props} />;
}

function SignOutItem() {
  const { pending } = useFormStatus();
  return (
    <DropdownMenuItem
      asChild
      disabled={pending}
      className={cn(row, "w-full text-left")}
      // Keep the menu, and so this form, mounted until the native submit runs. Radix turns
      // Enter and Space into a click on this button, so keyboard and pointer both submit once.
      onSelect={(event) => event.preventDefault()}
    >
      <button type="submit" aria-busy={pending || undefined}>
        {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : <LogOut aria-hidden="true" />}
        {frameCopy.signOut}
      </button>
    </DropdownMenuItem>
  );
}

export function AccountMenu({
  user,
  searchId,
  allSearches = false,
  className,
}: {
  user: AccountUser;
  searchId?: string | null;
  // Only for members of more than one search: "/" sends a single-search owner straight back.
  allSearches?: boolean;
  className?: string;
}) {
  const name = user.name?.trim() || null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={frameCopy.accountMenu(personName(user))}
          className={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150 hover:bg-chip data-[state=open]:bg-chip",
            className,
          )}
        >
          <Avatar name={name ?? user.email} id={user.id} size="md" />
        </button>
      </DropdownMenuTrigger>
      <MenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 px-3 pt-2.5 pb-2">
          {name ? <span className="truncate text-[15px] font-semibold text-ink">{name}</span> : null}
          <span className="truncate text-sm text-muted">{user.email}</span>
        </DropdownMenuLabel>
        {allSearches ? (
          <DropdownMenuItem asChild className={row}>
            <Link href="/">
              <LayoutGrid aria-hidden="true" />
              {frameCopy.allSearches}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {searchId ? (
          <DropdownMenuItem asChild className={row}>
            <Link href={`/s/${searchId}/settings`}>
              <Settings aria-hidden="true" />
              {frameCopy.searchSettings}
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild className={row}>
          <Link href={searchId ? `/notifications?searchId=${encodeURIComponent(searchId)}#updates` : "/notifications#updates-scope-title"}>
            <Bell aria-hidden="true" />
            {digestCopy.title}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={row}>
          <Link href="/account">
            <CircleUser aria-hidden="true" />
            {frameCopy.account}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <form action={signOutAction}>
          <SignOutItem />
        </form>
        {/* The build version (docs/specs/visible-version.md): a label, not an item, so it is never focused. */}
        {/* A short landscape screen has no room for it below Sign out; Account and sign-in still show it. */}
        <DropdownMenuSeparator className="[@media(max-height:499px)]:hidden" />
        <DropdownMenuLabel className="px-3 pt-1.5 pb-2 font-normal tabular-nums [@media(max-height:499px)]:hidden">{accountCopy.version(appVersion, appCommit)}</DropdownMenuLabel>
      </MenuContent>
    </DropdownMenu>
  );
}
