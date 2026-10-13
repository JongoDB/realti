"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { listCopy } from "@/lib/copy/list";
import { errorMessage } from "@/lib/errors";
import { fetchListingPhotosAction } from "./homes/actions";

// For the household (buyer and partner): homes saved before Realti kept listing photos show the
// placeholder. Get listing photos reads their listings once each, up to 12 at a time, and stores
// only the photos (docs/specs/ui-overhaul.md § Listing image). The list refreshes when it's done.
export function ListingPhotosNotice({ searchId, count }: { searchId: string; count: number }) {
  const [pending, startTransition] = useTransition();

  function run() {
    startTransition(async () => {
      const result = await fetchListingPhotosAction(searchId).catch(() => ({ ok: false as const, code: null }));
      if (!result.ok) {
        toast.error(errorMessage(result.code));
        return;
      }
      toast(listCopy.photos.found(result.found, result.tried));
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-control border border-line bg-surface py-1.5 pr-1.5 pl-3.5">
      <p className="text-sm text-ink">{listCopy.photos.missing(count)}</p>
      <Button variant="secondary" pending={pending} onClick={run} className="px-3.5 text-sm">
        {listCopy.photos.get}
      </Button>
    </div>
  );
}
