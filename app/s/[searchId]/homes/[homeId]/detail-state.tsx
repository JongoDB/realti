"use client";

import { createContext, useContext, useOptimistic, useState, useTransition, type ReactNode } from "react";
import { toast } from "@/components/ui/toaster";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage } from "@/lib/errors";
import type { VoteValue } from "@/lib/homes/collaborate";
import { castVoteAction } from "./actions";
import type { OfferDraft } from "./offer-draft";

type MyVote = { vote: VoteValue | null; note: string | null };

type DetailState = {
  searchId: string;
  homeId: string;
  // <realtor> in the copy: a first name, or "your realtor".
  realtor: string;
  // The realtor is the viewer: copy that would name <realtor> speaks to everyone instead.
  viewerIsRealtor: boolean;
  // The search has a realtor. Without one, a request can be drafted but not sent.
  hasRealtor: boolean;
  vote: VoteValue | null;
  note: string | null;
  votePending: boolean;
  castVote: (vote: VoteValue | null) => void;
  // The vote note sheet's text. The phone bar and the desktop panel each open their own sheet,
  // and a sheet's content remounts when the window crosses 768px, so the text lives here.
  noteDraft: string;
  setNoteDraft: (text: string) => void;
  offerDraft: OfferDraft;
  setOfferDraft: (update: (draft: OfferDraft) => OfferDraft) => void;
};

const DetailContext = createContext<DetailState | null>(null);

export function useDetail() {
  const state = useContext(DetailContext);
  if (!state) throw new Error("useDetail needs a DetailProvider");
  return state;
}

// The viewer's vote, shared by the phone vote bar, the desktop decision panel, and their row in
// the household verdict. A vote shows at once (useOptimistic), then a toast offers Undo; a failed
// save rolls back with an error toast (docs/specs/ui-overhaul.md § Forms, feedback, and errors).
export function DetailProvider({
  searchId,
  homeId,
  realtor,
  viewerIsRealtor,
  hasRealtor,
  myVote,
  offerDraft: initialOfferDraft,
  children,
}: {
  searchId: string;
  homeId: string;
  realtor: string;
  viewerIsRealtor: boolean;
  hasRealtor: boolean;
  myVote: MyVote;
  offerDraft: OfferDraft;
  children: ReactNode;
}) {
  const [optimistic, setOptimistic] = useOptimistic(myVote);
  const [votePending, startVote] = useTransition();
  const [noteDraft, setNoteDraft] = useState(myVote.note ?? "");
  const [offerDraft, setOfferDraftState] = useState(initialOfferDraft);

  function save(next: MyVote, note: string | null | undefined, undo: MyVote | null) {
    startVote(async () => {
      setOptimistic(next);
      const result = await castVoteAction(searchId, homeId, next.vote, note);
      if (!result.ok) {
        toast.error(errorMessage(result.code));
        return;
      }
      if (!undo) return;
      toast(next.vote ? detailCopy.voted(next.vote) : detailCopy.voteCleared, {
        action: {
          label: detailCopy.undo,
          // Undo puts back the vote and the note it had; clearing deleted both.
          onClick: () => save(undo, undo.vote ? undo.note : undefined, null),
        },
      });
    });
  }

  function castVote(vote: VoteValue | null) {
    const before = { vote: optimistic.vote, note: optimistic.note };
    save({ vote, note: vote ? before.note : null }, undefined, before);
  }

  return (
    <DetailContext
      value={{
        searchId,
        homeId,
        realtor,
        viewerIsRealtor,
        hasRealtor,
        vote: optimistic.vote,
        note: optimistic.note,
        votePending,
        castVote,
        noteDraft,
        setNoteDraft,
        offerDraft,
        setOfferDraft: (update) => setOfferDraftState(update),
      }}
    >
      {children}
    </DetailContext>
  );
}
