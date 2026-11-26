"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { buyerAgreementCopy as copy, buyerAgreementQuestions } from "@/lib/copy/buyer-agreement";

export function AskAgentQuestions() {
  const trigger = useRef<HTMLButtonElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const copying = useRef(false);
  const [pending, setPending] = useState(false);
  const [copies, setCopies] = useState(0);
  const [error, setError] = useState("");
  async function copyQuestions() {
    if (copying.current) return;
    copying.current = true; setPending(true); setError("");
    try {
      await navigator.clipboard.writeText(buyerAgreementQuestions);
      setCopies(count => count + 1);
    } catch {
      setCopies(0); setError(copy.copyFailed);
      requestAnimationFrame(() => alert.current?.focus());
    } finally { copying.current = false; setPending(false); }
  }
  return <Dialog onOpenChange={() => { setCopies(0); setError(""); }}>
    <DialogTrigger asChild><Button ref={trigger} type="button" variant="secondary">{copy.askAgent}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); copyButton.current?.focus(); }} onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <DialogHeader><DialogTitle>{copy.askAgent}</DialogTitle></DialogHeader>
      <p className="select-text whitespace-pre-wrap break-words text-sm leading-relaxed">{buyerAgreementQuestions}</p>
      <p role="status" aria-live="polite" className="text-sm">{copies ? <span key={copies}>{copy.copied}</span> : null}</p>
      {error ? <p ref={alert} tabIndex={-1} role="alert" className="text-sm text-no-text">{error}</p> : null}
      <DialogFooter><Button ref={copyButton} type="button" pending={pending} onClick={copyQuestions}>{copy.copyQuestions}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
