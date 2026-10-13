"use client";

import { Lock, MoreHorizontal, Send } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toaster";
import { detailCopy } from "@/lib/copy/detail";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  editHouseholdNoteAction,
  postCommentAction,
  postHouseholdNoteAction,
  removeCommentAction,
  removeHouseholdNoteAction,
  type DetailFormState,
} from "./actions";
import { useDetail } from "./detail-state";

export type ThreadItem = {
  id: string;
  author: string;
  // The author's user id, which picks their avatar color on every screen.
  authorId: string;
  formerMember: boolean;
  // "2h ago", worked out on the server so the markup matches after hydration.
  when: string;
  body: string;
  canDelete: boolean;
  canEdit: boolean;
};

type Kind = "comment" | "note";

// The composer: one line, its placeholder saying who can see it, and a send button (an icon on
// phone, "Post" on desktop). An error keeps the text and shows under the field.
function Composer({ kind }: { kind: Kind }) {
  const { searchId, homeId, realtor, viewerIsRealtor } = useDetail();
  const [body, setBody] = useState("");
  const errorId = useId();
  const [state, formAction, pending] = useActionState(async (previous: DetailFormState, formData: FormData) => {
    const result = await (kind === "comment" ? postCommentAction : postHouseholdNoteAction)(previous, formData);
    if (result?.ok) {
      setBody("");
      toast(kind === "comment" ? detailCopy.commentPosted : detailCopy.notePosted);
    }
    return result;
  }, null);
  const error = state && !state.ok ? errorMessage(state.code) : null;
  const commentCopy = viewerIsRealtor
    ? { label: detailCopy.commentEveryone, placeholder: detailCopy.commentEveryone }
    : { label: detailCopy.commentLabel(realtor), placeholder: detailCopy.commentPlaceholder(realtor) };
  const label = kind === "comment" ? commentCopy.label : detailCopy.noteLabel(realtor);
  const submit = kind === "comment" ? detailCopy.postComment : detailCopy.postNote;

  return (
    <form action={formAction} className="mt-3.5">
      <input type="hidden" name="searchId" value={searchId} />
      <input type="hidden" name="homeId" value={homeId} />
      <div className="flex gap-2">
        <label
          className={cn(
            "flex h-11 min-w-0 flex-1 items-center rounded-control border border-line-strong bg-ground/60 px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand",
            error && "border-no",
          )}
        >
          <span className="sr-only">{label}</span>
          <input
            name="body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={kind === "comment" ? commentCopy.placeholder : detailCopy.notePlaceholder}
            maxLength={2000}
            required
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted focus-visible:outline-none"
          />
        </label>
        <Button
          type="submit"
          pending={pending}
          aria-label={submit}
          className="size-11 shrink-0 p-0 text-sm font-[650] lg:w-auto lg:px-4"
        >
          {pending ? null : <Send aria-hidden="true" strokeWidth={2.2} className="size-[18px] lg:hidden" />}
          <span className="hidden lg:inline">{detailCopy.post}</span>
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-sm text-no-text">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function NoteEditor({ item, onDone }: { item: ThreadItem; onDone: () => void }) {
  const { searchId, homeId } = useDetail();
  const [body, setBody] = useState(item.body);
  const errorId = useId();
  const [state, formAction, pending] = useActionState(async (previous: DetailFormState, formData: FormData) => {
    const result = await editHouseholdNoteAction(previous, formData);
    if (result?.ok) {
      toast(detailCopy.noteSaved);
      onDone();
    }
    return result;
  }, null);
  const error = state && !state.ok ? errorMessage(state.code) : null;
  return (
    <form action={formAction} className="mt-1 flex flex-col gap-2">
      <input type="hidden" name="searchId" value={searchId} />
      <input type="hidden" name="homeId" value={homeId} />
      <input type="hidden" name="noteId" value={item.id} />
      <label className="sr-only" htmlFor={`edit-${item.id}`}>
        {detailCopy.editNoteLabel}
      </label>
      <textarea
        id={`edit-${item.id}`}
        name="body"
        rows={3}
        maxLength={2000}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-brand aria-invalid:border-no"
      />
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-no-text">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" pending={pending} className="h-11">
          {detailCopy.saveNote}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-11" onClick={onDone}>
          {detailCopy.cancel}
        </Button>
      </div>
    </form>
  );
}

function Thread({
  kind,
  items,
  empty,
  onRemove,
}: {
  kind: Kind;
  items: ThreadItem[];
  empty: string;
  onRemove: (kind: Kind, id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (items.length === 0) return <p className="pt-3.5 text-sm text-muted">{empty}</p>;
  return (
    <ol className="flex flex-col gap-3.5 pt-3.5">
      {items.map((item) => (
        <li key={item.id} className="group flex gap-2.5">
          <Avatar name={item.author} id={item.authorId} className="size-[30px] text-xs font-[650]" />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] leading-[1.3]">
                <b className="font-[650]">{item.author}</b>{" "}
                {item.formerMember ? <span className="text-muted">{detailCopy.formerMember} · </span> : null}
                <span className="text-muted">{item.when}</span>
              </p>
              {item.canDelete || item.canEdit ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={detailCopy.threadActions(item.author)}
                      className="relative -my-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted after:absolute after:-inset-2 hover:bg-chip focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"
                    >
                      <MoreHorizontal aria-hidden="true" className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {item.canEdit ? (
                      <DropdownMenuItem onSelect={() => setEditing(item.id)}>{detailCopy.editNote}</DropdownMenuItem>
                    ) : null}
                    {item.canDelete ? (
                      <DropdownMenuItem className="text-no-text" onSelect={() => onRemove(kind, item.id)}>
                        {kind === "comment" ? detailCopy.deleteComment : detailCopy.deleteNote}
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            {editing === item.id ? (
              <NoteEditor item={item} onDone={() => setEditing(null)} />
            ) : (
              <p className="mt-0.5 text-sm leading-[1.45] break-words whitespace-pre-line">{item.body}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

const undoMs = 5000;

// "Message <realtor>" on Offers links here as #comments (app/s/[searchId]/offers/page.tsx).
const commentsAnchor = "comments";

// Comments (everyone) and household notes (buyer and partner only: the notes tab and its
// contents exist only when the server sent notes, exactly as lib/homes/collaborate.ts reads them).
export function Conversation({ comments, notes }: { comments: ThreadItem[]; notes?: ThreadItem[] }) {
  const { searchId, homeId, realtor } = useDetail();
  // A deleted message disappears at once and is deleted after the Undo window
  // (docs/specs/ui-overhaul.md § Forms, feedback, and errors).
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const pending = useRef(new Map<string, { kind: Kind; timer: number }>());

  function commit(kind: Kind, id: string) {
    pending.current.delete(id);
    const remove = kind === "comment" ? removeCommentAction : removeHouseholdNoteAction;
    void remove(searchId, homeId, id).then((result) => {
      if (result.ok) return;
      setHidden((list) => list.filter((item) => item !== id));
      toast.error(errorMessage(result.code));
    });
  }

  function onRemove(kind: Kind, id: string) {
    setHidden((list) => [...list, id]);
    const timer = window.setTimeout(() => commit(kind, id), undoMs);
    pending.current.set(id, { kind, timer });
    toast(kind === "comment" ? detailCopy.commentDeleted : detailCopy.noteDeleted, {
      duration: undoMs,
      action: {
        label: detailCopy.undo,
        onClick: () => {
          window.clearTimeout(timer);
          pending.current.delete(id);
          setHidden((list) => list.filter((item) => item !== id));
        },
      },
    });
  }

  // Leaving the page inside the Undo window still deletes.
  useEffect(() => {
    const waiting = pending.current;
    return () => {
      for (const [id, { kind, timer }] of waiting) {
        window.clearTimeout(timer);
        void (kind === "comment" ? removeCommentAction : removeHouseholdNoteAction)(searchId, homeId, id);
      }
      waiting.clear();
    };
  }, [searchId, homeId]);

  // The Comments tab opens by default, and again whenever the URL's hash points at the comments,
  // even after a switch to Household notes. A link from Offers lands while the page's loading
  // skeleton shows, so the router's own scroll to #comments finds nothing: scroll here instead.
  const [openTab, setOpenTab] = useState<string>("comments");
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const showComments = () => {
      if (window.location.hash !== `#${commentsAnchor}`) return;
      setOpenTab("comments");
      section.current?.scrollIntoView({ block: "start" });
    };
    showComments();
    window.addEventListener("hashchange", showComments);
    return () => window.removeEventListener("hashchange", showComments);
  }, []);

  const shownComments = comments.filter((item) => !hidden.includes(item.id));
  const shownNotes = notes?.filter((item) => !hidden.includes(item.id));
  const tab = "-mb-px h-11 px-1 text-sm font-[550] data-[state=active]:font-[650]";

  return (
    <section
      ref={section}
      id={commentsAnchor}
      aria-label={detailCopy.conversation}
      className="scroll-mt-4 rounded-card border border-line bg-surface px-4 pt-1.5 pb-4 lg:px-[18px] lg:pb-[18px]"
    >
      <Tabs value={openTab} onValueChange={setOpenTab}>
        <TabsList aria-label={detailCopy.conversation} className="gap-1 border-line/70">
          <TabsTrigger value="comments" className={cn(tab, "mr-3.5 lg:mr-[18px]")}>
            {detailCopy.commentsTab(shownComments.length)}
          </TabsTrigger>
          {shownNotes ? (
            <TabsTrigger value="notes" className={cn(tab, "flex items-center gap-1.5")}>
              <Lock aria-hidden="true" className="size-3.5" strokeWidth={2.2} />
              {detailCopy.notesTab(shownNotes.length)}
            </TabsTrigger>
          ) : null}
        </TabsList>
        {/* Both panels stay mounted, so a half-typed message survives a tab switch. */}
        <TabsContent value="comments" forceMount className="data-[state=inactive]:hidden">
          <Thread kind="comment" items={shownComments} empty={detailCopy.noComments} onRemove={onRemove} />
          <Composer kind="comment" />
        </TabsContent>
        {shownNotes ? (
          <TabsContent value="notes" forceMount className="data-[state=inactive]:hidden">
            <p className="flex items-center gap-1.5 pt-3.5 text-[13px] text-muted">
              <Lock aria-hidden="true" className="size-3.5 shrink-0" />
              {detailCopy.notesHelper(realtor)}
            </p>
            <Thread kind="note" items={shownNotes} empty={detailCopy.noNotes} onRemove={onRemove} />
            <Composer kind="note" />
          </TabsContent>
        ) : null}
      </Tabs>
    </section>
  );
}
