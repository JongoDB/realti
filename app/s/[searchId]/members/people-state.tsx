"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { toast } from "@/components/ui/toaster";
import { peopleCopy } from "@/lib/copy/rest";
import type { InviteResult } from "./actions";

// Invites whose email didn't go out. Realti stores no delivery record for an invite (email_dispatches
// counts magic links only), so the invite command's emailDelivered result is the source, held here
// for the page so the pending row can say so and offer Resend.
type PeopleState = {
  undelivered: ReadonlySet<string>;
  // Reports an invite or a resend: a toast, and the row's delivery state.
  reportInvite: (result: Extract<InviteResult, { ok: true }>) => void;
};

const PeopleContext = createContext<PeopleState>({ undelivered: new Set(), reportInvite: () => {} });

export function PeopleProvider({ children }: { children?: ReactNode }) {
  const [undelivered, setUndelivered] = useState<ReadonlySet<string>>(new Set());
  const reportInvite = useCallback((result: Extract<InviteResult, { ok: true }>) => {
    setUndelivered((current) => {
      const next = new Set(current);
      if (result.emailDelivered) next.delete(result.invitationId);
      else next.add(result.invitationId);
      return next;
    });
    if (result.emailDelivered) toast(peopleCopy.sent(result.email));
    else toast.error(peopleCopy.sendFailed(result.email));
  }, []);
  const value = useMemo(() => ({ undelivered, reportInvite }), [undelivered, reportInvite]);
  return <PeopleContext value={value}>{children}</PeopleContext>;
}

export function usePeople() {
  return useContext(PeopleContext);
}
