"use client";

import { isRedirectError } from "next/dist/client/components/redirect-error";
import { unstable_rethrow } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { Button } from "@/components/ui/button";
import { leaveSearchCopy as copy } from "@/lib/copy/search-management";
import { errorMessage, fallbackErrorMessage } from "@/lib/errors";
import { leaveSearchAction } from "./actions";

export function LeaveSearch({ searchId, searchName, buyer, onDeal }: {
  searchId: string; searchName: string; buyer: string; onDeal: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={copy.title(searchName)}
      body={<>{copy.body(buyer)}{onDeal ? <span className="mt-3 block font-medium text-ink">{copy.dealWarning}</span> : null}{error ? <span role="alert" className="mt-3 block text-no-text">{error}</span> : null}</>}
      confirmLabel={copy.confirm}
      trigger={<Button variant="destructive" className="border border-line-strong">{copy.confirm}</Button>}
      onOpenChange={() => setError(null)}
      onConfirm={async () => {
        setError(null);
        let result;
        try { result = await leaveSearchAction(searchId); }
        catch (failure) {
          // Next has scheduled navigation. Keep Confirm locked until this dialog unmounts,
          // rather than letting ConfirmDialog's rejection handler re-enable a second Leave.
          if (isRedirectError(failure)) return new Promise<never>(() => {});
          // Other framework interrupts still retain their ordinary control flow.
          unstable_rethrow(failure);
          setError(fallbackErrorMessage);
          toast.error(fallbackErrorMessage);
          throw failure;
        }
        if (result && !result.ok) {
          const message = errorMessage(result.code);
          setError(message);
          throw new Error(message);
        }
      }}
    />
  );
}
