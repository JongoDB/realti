"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { EvidenceDate, RuleSource } from "@/components/realti/rule-source";
import { planCopy as copy } from "@/lib/copy/plan";
import { confirmStepDateAction, readDateConfirmationAction, removePlanStepAction } from "./review-actions";
import { planActionError } from "./action-error";

type DateRead = Extract<Awaited<ReturnType<typeof readDateConfirmationAction>>, { ok: true }>;
export function DateConfirmation({ searchId, stepId, label = "Confirm date", onSaved }: { searchId: string; stepId: string; label?: string; onSaved?: () => void }) {
  const [open, setOpen] = useState(false), [view, setView] = useState<DateRead | null>(null);
  const [error, setError] = useState(""), [pending, start] = useTransition();
  const alert = useRef<HTMLParagraphElement>(null), nonce = useRef<string | null>(null);
  const saved = useRef(false);
  const router = useRouter();
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  async function load() {
    const current = await readDateConfirmationAction(searchId, stepId);
    if (!current.ok) { setView(null); setError(planActionError(current.code)); return; }
    setView(current); nonce.current = crypto.randomUUID();
  }
  function show() {
    saved.current = false;
    setOpen(true); setView(null); setError("");
    start(async () => { try { await load(); } catch { setError(copy.actionFailed); } });
  }
  function confirm() {
    if (!view || !view.eligible || !view.expectedProposalHash || pending) return;
    const current = view;
    const mutationId = nonce.current ?? (nonce.current = crypto.randomUUID());
    setError("");
    start(async () => {
      try {
        const result = await confirmStepDateAction(searchId, stepId, { mutationId, expectedVersion: current.expectedVersion, expectedProposalHash: current.expectedProposalHash });
        if (!result.ok) {
          if (result.code === "stale_proposal" || result.code === "stale_step") await load();
          setError(planActionError(result.code)); return;
        }
        saved.current = true;
        setOpen(false); nonce.current = null; router.refresh();
      } catch { setError(copy.actionFailed); }
    });
  }
  return <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
    <DialogTrigger asChild><Button variant="secondary" onClick={show}>{label}</Button></DialogTrigger>
    <DialogContent onCloseAutoFocus={event => {
      if (saved.current) {
        event.preventDefault();
        if (onSaved) onSaved(); else document.getElementById("plan-step-heading")?.focus();
      }
    }}>
      <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{copy.aiNotice}</DialogDescription></DialogHeader>
      {pending && !view ? <p role="status">{copy.loadingDate}</p> : null}
      {view ? <div className="grid min-w-0 gap-4 break-words [overflow-wrap:anywhere]">
        <p className="font-semibold">{view.title}</p>
        <p className="text-sm">{copy.dateLabels[view.date.kind]}{view.date.on ? <> · <EvidenceDate value={view.date.on} /></> : null}{view.date.kind === "proposed" || view.date.kind === "unresolved" ? ` · ${copy.confirmDateInputs(view.source.askRole ?? "agent or attorney")}` : null}</p>
        <p className="text-sm text-muted">{view.date.cutoff ? `${view.date.cutoff} · ${view.date.zone ?? copy.notOnFile}` : `${copy.noCutoff} · ${copy.ask(view.source.askRole ?? "agent or attorney")}`}</p>
        {view.date.computedUtc ? <p className="text-sm">{copy.calculatedInstant}: {view.date.computedUtc}</p> : null}
        <dl className="grid text-sm">{view.date.derivation.map((row, i) => <div key={i} className="grid grid-cols-2 gap-3 border-t border-line py-2"><dt className="text-muted">{row.label}</dt><dd className="min-w-0 text-right">{row.value ?? copy.notOnFile}</dd></div>)}</dl>
        {view.date.missing.map((text, i) => <p key={i} className="text-sm">{text}</p>)}
        <RuleSource value={view.source} />
        {!view.eligible ? <p className="text-sm">{copy.dateUnresolved}</p> : null}
      </div> : null}
      {error ? <p role="alert" ref={alert} tabIndex={-1} className="text-sm text-no-text">{error}</p> : null}
      <DialogFooter><Button variant="secondary" pending={pending} onClick={() => setOpen(false)}>{copy.cancel}</Button>
        {view?.eligible ? <Button pending={pending} onClick={confirm}>{label}</Button> : null}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
export function RemovePlanStep({ searchId, stepId, expectedVersion, onSaved }: { searchId: string; stepId: string; expectedVersion: string; onSaved?: () => void }) {
  const [open, setOpen] = useState(false), [error, setError] = useState(""), [pending, start] = useTransition();
  const nonce = useRef<string | null>(null), alert = useRef<HTMLParagraphElement>(null), router = useRouter();
  const saved = useRef(false);
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  function remove() {
    if (pending) return;
    const mutationId = nonce.current ?? (nonce.current = crypto.randomUUID());
    setError(""); start(async () => {
      try {
        const result = await removePlanStepAction(searchId, stepId, { mutationId, expectedVersion });
        if (!result.ok) { setError(planActionError(result.code)); return; }
        saved.current = true;
        setOpen(false); router.refresh();
      } catch { setError(copy.actionFailed); }
    });
  }
  return <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
    <DialogTrigger asChild><Button variant="destructive" onClick={() => { saved.current = false; nonce.current = null; setError(""); setOpen(true); }}>{copy.remove}</Button></DialogTrigger>
    <DialogContent onCloseAutoFocus={event => {
      if (saved.current) {
        event.preventDefault(); onSaved?.(); document.getElementById("plan-step-heading")?.focus();
      }
    }}><DialogHeader><DialogTitle>{copy.remove}</DialogTitle><DialogDescription>{copy.removeHelp}</DialogDescription></DialogHeader>
      {error ? <p ref={alert} role="alert" tabIndex={-1} className="text-sm text-no-text">{error}</p> : null}
      <DialogFooter><Button variant="secondary" pending={pending} onClick={() => setOpen(false)}>{copy.cancel}</Button><Button variant="destructive" pending={pending} onClick={remove}>{copy.remove}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

// This wrapper survives the controls disappearing after a successful mutation.
export function StepActionControls({ searchId, stepId, expectedVersion, canConfirmDate, canRemove }: { searchId: string; stepId: string; expectedVersion: string; canConfirmDate: boolean; canRemove: boolean }) {
  const [savedCount, setSavedCount] = useState(0);
  function saved() { setSavedCount(count => count + 1); document.getElementById("plan-step-heading")?.focus(); }
  return <div className="grid gap-3">
    <div className="flex flex-wrap gap-2">
      {canConfirmDate ? <DateConfirmation searchId={searchId} stepId={stepId} onSaved={saved} /> : null}
      {canRemove ? <RemovePlanStep searchId={searchId} stepId={stepId} expectedVersion={expectedVersion} onSaved={saved} /> : null}
    </div>
    <p role="status" aria-live="polite" className="text-sm">{savedCount ? <span key={savedCount}>{copy.planSaved}</span> : null}</p>
  </div>;
}
