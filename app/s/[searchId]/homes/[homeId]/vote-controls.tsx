"use client";

import { useActionState, useId, useState, type ReactElement } from "react";
import { VoteButtons } from "@/components/realti/vote-buttons";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage } from "@/lib/errors";
import { saveVoteNoteAction, type DetailFormState } from "./actions";
import { useDetail } from "./detail-state";

// The note that goes with the viewer's vote, in a sheet: the note, Save note, and Clear vote.
// It opens only once they have voted, because a note belongs to a vote.
function VoteNoteSheet({ trigger }: { trigger: ReactElement }) {
  const { searchId, homeId, realtor, viewerIsRealtor, vote, note, noteDraft, setNoteDraft, castVote } = useDetail();
  const [open, setOpen] = useState(false);
  const fieldId = useId();
  const errorId = useId();
  const [state, formAction, pending] = useActionState(async (previous: DetailFormState, formData: FormData) => {
    const result = await saveVoteNoteAction(previous, formData);
    if (result?.ok) {
      toast(detailCopy.voteNoteSaved);
      setOpen(false);
    }
    return result;
  }, null);
  const error = state && !state.ok ? errorMessage(state.code) : null;

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // Start from the saved note, unless an error left unsaved text to fix.
        if (next && !error) setNoteDraft(note ?? "");
        setOpen(next);
      }}
    >
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{detailCopy.voteNoteTitle}</SheetTitle>
          <SheetDescription>
            {viewerIsRealtor ? detailCopy.voteNoteHelperEveryone : detailCopy.voteNoteHelper(realtor)}
          </SheetDescription>
        </SheetHeader>
        <form action={formAction} className="contents">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <input type="hidden" name="vote" value={vote ?? ""} />
          <div className="flex flex-col gap-1.5 px-5 pt-2 md:px-0 md:pt-0">
            <Label htmlFor={fieldId}>{detailCopy.voteNoteLabel}</Label>
            <Textarea
              id={fieldId}
              name="note"
              rows={4}
              maxLength={500}
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
            {error ? (
              <p id={errorId} role="alert" className="text-sm text-no-text">
                {error}
              </p>
            ) : null}
          </div>
          <SheetFooter>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setOpen(false);
                castVote(null);
              }}
            >
              {detailCopy.clearVote}
            </Button>
            <Button type="submit" pending={pending}>
              {detailCopy.saveVoteNote}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

// The phone's vote bar (docs/mockups/Detail.dc.html): fixed at the bottom where the tab bar would
// be, with "Your vote", the note button, and 48px Yes, Maybe, and No.
export function VoteBar() {
  const { vote, note, castVote, votePending } = useDetail();
  return (
    <div
      data-slot="vote-bar"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/97 pt-2.5 pr-[max(1rem,env(safe-area-inset-right))] pb-[max(24px,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] lg:hidden"
    >
      {/* Keep a focused control clear of the bar when the page scrolls to it. */}
      <style>{"@media (max-width: 1023.98px) { html { scroll-padding-bottom: 136px; } }"}</style>
      <div className="mx-auto max-w-2xl">
        <div className="mb-2 flex min-h-7 items-center justify-between">
          <span className="text-[13px] font-semibold">{detailCopy.yourVote}</span>
          {vote ? (
            <VoteNoteSheet
              trigger={
                <button
                  type="button"
                  className="relative h-7 text-[13px] font-semibold text-brand after:absolute after:-inset-x-2 after:-inset-y-2"
                >
                  {note ? detailCopy.editVoteNote : detailCopy.addNote}
                </button>
              }
            />
          ) : null}
        </div>
        <VoteButtons variant="bar" value={vote} onVote={castVote} pending={votePending} />
      </div>
    </div>
  );
}

// The decision panel's vote (docs/mockups/DesktopDetail.dc.html): 46px buttons and the note link.
export function PanelVote() {
  const { vote, note, castVote, votePending } = useDetail();
  return (
    <>
      <div className="mb-2.5 text-sm font-[650]">{detailCopy.yourVote}</div>
      <VoteButtons
        variant="bar"
        value={vote}
        onVote={castVote}
        pending={votePending}
        className="[&_button]:h-[46px]"
      />
      {vote ? (
        <VoteNoteSheet
          trigger={
            <button
              type="button"
              className="relative mt-2 h-9 self-start text-sm font-semibold text-brand after:absolute after:inset-x-0 after:-inset-y-1 hover:text-brand-strong"
            >
              {note ? detailCopy.editYourVoteNote : detailCopy.addYourVoteNote}
            </button>
          }
        />
      ) : null}
    </>
  );
}
