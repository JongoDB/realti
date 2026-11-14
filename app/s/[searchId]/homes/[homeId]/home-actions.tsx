"use client";

import { postNativeMessage, nativeHaptic } from "@/lib/native/client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { homeCopy } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage, fallbackErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { removeHomeAction } from "./actions";

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast.error(fallbackErrorMessage);
  }
}

// The phone hero's round white buttons (Detail.dc.html): a 36px circle in a 44px target.
export const roundButton =
  "flex size-11 items-center justify-center rounded-full focus-visible:outline-offset-[-2px] [&>span]:flex [&>span]:size-9 [&>span]:items-center [&>span]:justify-center [&>span]:rounded-full [&>span]:bg-surface/95 [&>span]:text-ink";

function ShareIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <path d="m16 6-4-4-4 4" />
      <path d="M12 2v13" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

// Shares the page with the phone's share sheet where there is one, otherwise copies its link.
export function ShareButton({ title }: { title: string }) {
  async function share() {
    const url = window.location.href;
    if (postNativeMessage({ version: 1, type: "share", url, title })) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
      } catch {
        // Closing the share sheet rejects; there is nothing to report.
      }
      return;
    }
    await copyText(url, detailCopy.linkCopied);
  }
  return (
    <button type="button" aria-label={detailCopy.share} className={roundButton} onClick={() => void share()}>
      <span>
        <ShareIcon />
      </span>
    </button>
  );
}

export function CopyAddressButton({ address, className, children }: { address: string; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={className} onClick={() => void copyText(address, detailCopy.addressCopied)}>
      {children}
    </button>
  );
}

// Remove this home: a confirm dialog, then back to the list with a toast. It stays open, with an
// error toast, when the home can't go (a request was sent meanwhile).
export function RemoveHomeDialog({
  searchId,
  homeId,
  street,
  trigger,
  open,
  onOpenChange,
}: {
  searchId: string;
  homeId: string;
  street: string;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={homeCopy.removeTitle(street)}
      body={homeCopy.removeBody}
      confirmLabel={homeCopy.removeConfirm}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={async () => {
        const result = await removeHomeAction(searchId, homeId);
        if (!result.ok) {
          toast.error(errorMessage(result.code));
          throw new Error(result.code);
        }
        toast(detailCopy.homeRemoved);
        router.push(`/s/${searchId}`);
      }}
    />
  );
}

export function RemoveHomeButton({
  searchId,
  homeId,
  street,
  className,
}: {
  searchId: string;
  homeId: string;
  street: string;
  className?: string;
}) {
  return (
    <RemoveHomeDialog
      searchId={searchId}
      homeId={homeId}
      street={street}
      trigger={
        <button
          type="button"
          className={cn("h-11 px-3.5 text-sm font-semibold text-no-text hover:underline", className)}
        >
          {detailCopy.removeThisHome}
        </button>
      }
    />
  );
}

// The hero's More menu: Open on <site>, Copy address, Add photos, and Remove home.
export function MoreMenu({
  searchId,
  homeId,
  street,
  openLabel,
  openHref,
  address,
  onAddPhotos,
  canRemove,
}: {
  searchId: string;
  homeId: string;
  street: string;
  openLabel: string;
  openHref: string;
  address: string | null;
  onAddPhotos?: () => void;
  canRemove: boolean;
}) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <DropdownMenu onOpenChange={(open) => { if (open) nativeHaptic("medium"); }}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={detailCopy.moreActions} className={roundButton}>
            <span>
              <MoreIcon />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={openHref} target="_blank" rel="noopener noreferrer">
              {openLabel}
            </a>
          </DropdownMenuItem>
          {address ? (
            <DropdownMenuItem onSelect={() => void copyText(address, detailCopy.addressCopied)}>
              {detailCopy.copyAddress}
            </DropdownMenuItem>
          ) : null}
          {onAddPhotos ? <DropdownMenuItem onSelect={onAddPhotos}>{detailCopy.addPhotos}</DropdownMenuItem> : null}
          {canRemove ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-no-text" onSelect={() => setRemoving(true)}>
                {homeCopy.removeConfirm}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {canRemove ? (
        <RemoveHomeDialog
          searchId={searchId}
          homeId={homeId}
          street={street}
          open={removing}
          onOpenChange={setRemoving}
        />
      ) : null}
    </>
  );
}
