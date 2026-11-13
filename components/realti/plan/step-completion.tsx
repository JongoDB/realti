"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { completionCopy } from "@/lib/copy/plan";
import type { CompletionView } from "@/lib/plans/completion";
import { transitionStepAction } from "@/lib/plans/completion-actions";
import { StepHistory, StepTime } from "./step-history";

export function StepCompletion({ searchId, view, onSaved }: { searchId: string; view: CompletionView; onSaved?: (view: CompletionView) => void }) {
  const [saved, setSaved] = useState<{ base: CompletionView; view: CompletionView } | null>(null);
  const current = saved?.base === view ? saved.view : view;
  const dialogVersion = useRef(view.version);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const request = useRef<{ action: "start" | "complete" | "reopen"; mutationId: string; expectedVersion: string; note?: string } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const dialogOpen = open && current.canChange;
  useEffect(() => {
    if (error && (!invalid || !dialogOpen)) alert.current?.focus();
  }, [error, invalid, dialogOpen]);

  function fail(text: string, field = false) {
    setError(text); setInvalid(field);
    requestAnimationFrame(() => (field ? noteInput.current : alert.current)?.focus());
  }
  function submit(action: "start" | "complete" | "reopen") {
    if (pending) return;
    if (action === "complete" && ((current.requiresNote && !note.trim()) || [...note.trim()].length > 1000)) {
      fail(completionCopy.required, true); return;
    }
    if (!request.current || request.current.action !== action) request.current = { action, mutationId: crypto.randomUUID(), expectedVersion: action === "complete" ? dialogVersion.current : current.version, ...(action === "complete" ? { note } : {}) };
    const input = request.current;
    setError(""); setInvalid(false); setMessage("");
    startTransition(async () => {
      try {
        const result = await transitionStepAction(searchId, current.stepId, input);
        if (!result.ok) {
          fail(result.code === "stale_step" || result.code === "illegal_transition" ? completionCopy.stale : result.code === "validation" ? completionCopy.required : ["not_found", "forbidden", "unauthenticated"].includes(result.code) ? completionCopy.denied : completionCopy.failed);
          return;
        }
        setSaved({ base: view, view: result.view });
        setOpen(false); setMessage(completionCopy.saved); request.current = null; setNote("");
        if (action !== "complete") trigger.current?.focus();
        onSaved?.(result.view);
      } catch { fail(completionCopy.failed); }
    });
  }
  return <div ref={container} tabIndex={-1} className="grid min-w-0 gap-4 break-words text-ink">
    <p>Status: {current.status === "done" ? "Done" : current.status === "in_progress" ? "In progress" : "To do"}</p>
    {current.completed ? <p className="text-sm">{completionCopy.marked(current.completed.actor, current.completed.ownerRole)} · <StepTime at={current.completed.at} /></p> : null}
    {current.canChange ? <div className="flex flex-wrap gap-2">
      {current.status === "todo" ? <Button variant="secondary" pending={pending} onClick={() => submit("start")}>Start step</Button> : null}
      {current.status === "in_progress" && current.canReset ? <Button variant="secondary" pending={pending} onClick={() => submit("reopen")}>Reset to to do</Button> : null}
      <Button ref={trigger} pending={pending} onClick={() => {
        if (current.status === "done") { submit("reopen"); return; }
        setError(""); setInvalid(false); setMessage("");
        dialogVersion.current = current.version;
        request.current = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: current.version, note };
        setOpen(true);
      }}>{current.status === "done" ? "Reopen step" : "Mark done"}</Button>
    </div> : <p className="text-sm text-muted">{completionCopy.readOnly}</p>}
    <p role="status" aria-live="polite" className="text-sm">{message}</p>
    {!dialogOpen && error ? <p role="alert" tabIndex={-1} ref={alert}>{error}</p> : null}
    <Dialog open={dialogOpen} onOpenChange={next => { if (!pending) { setOpen(next); if (!next) { setError(""); request.current = null; } } }}>
      <DialogContent className="max-h-[calc(100%-2rem)] motion-reduce:animate-none" onCloseAutoFocus={event => { event.preventDefault(); ((error ? alert.current : null) ?? trigger.current ?? container.current)?.focus(); }}>
        <DialogHeader>
          <DialogTitle>{current.requiresNote ? completionCopy.warning(current.ownerLabel) : "Mark step done"}</DialogTitle>
          <DialogDescription>{current.title}</DialogDescription>
        </DialogHeader>
        <form noValidate className="grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); submit("complete"); }}>
          <fieldset className="grid min-w-0 gap-2" disabled={pending}>
            <legend className="sr-only">Completion note</legend>
            <Label htmlFor={`${id}-note`}>{completionCopy.note}{current.requiresNote ? "" : " (optional)"}</Label>
            <Textarea ref={noteInput} id={`${id}-note`} rows={5} className="resize-none" value={note} required={current.requiresNote} aria-invalid={invalid || undefined} aria-describedby={`${id}-help${invalid ? ` ${id}-error` : ""}`} onChange={event => {
              setNote(event.target.value); request.current = null; setInvalid(false); setError("");
            }} />
            <p id={`${id}-help`} className="text-sm text-muted">{completionCopy.help}</p>
          </fieldset>
          {error ? <p id={`${id}-error`} role="alert" tabIndex={-1} ref={alert} className="text-sm text-no-text">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" pending={pending} onClick={() => { setOpen(false); setError(""); request.current = null; }}>Cancel</Button>
            <Button type="submit" pending={pending}>{current.requiresNote ? "Mark done myself" : "Mark done"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <StepHistory entries={current.history} />
  </div>;
}
