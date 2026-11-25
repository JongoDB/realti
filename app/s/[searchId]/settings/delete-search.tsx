"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { CodeForm } from "@/components/realti/code-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dataRightsCopy as copy, deletionError } from "@/lib/copy/data-rights";
import { errorMessage } from "@/lib/errors";
import { authLimitCode } from "@/lib/native/sign-in-errors";
import { confirmDeletionCodeAction, scheduleSearchDeletionAction, sendDeletionConfirmCodeAction, undoSearchDeletionAction } from "./actions";

export function DeletionFocus({ targetId }: { targetId: string }) {
  useEffect(() => { document.getElementById(targetId)?.focus(); }, [targetId]);
  return null;
}

export function DeletionSignIn({ searchId, email }: { searchId: string; email: string }) {
  const [sends, setSends] = useState(0);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (sends) document.getElementById("sign-in-code")?.focus(); }, [sends]);
  return <div className="mt-4">
    <h3 className="font-semibold text-ink">{copy.confirmTitle}</h3>
    <p className="mt-1 text-sm text-muted">{copy.confirmBody}</p>
    <Button variant="secondary" pending={pending} className="mt-4" onClick={() => start(async () => {
      setError(null);
      try {
        const result = await sendDeletionConfirmCodeAction(searchId);
        if (!result.ok) {
          setError(authLimitCode(result.code) ? errorMessage(result.code, result.retryAfter) : deletionError(result.code));
          return;
        }
        setSends(count => count + 1);
      } catch { setError(copy.fallbackError); }
    })}>{copy.sendCode}</Button>
    {error ? <p role="alert" className="mt-3 text-sm text-no-text">{error}</p> : null}
    {sends ? <div className="mt-4"><p role="status" className="text-sm text-muted">{copy.codeSent(email)}</p><CodeForm key={sends} verify={code => confirmDeletionCodeAction(searchId, code)} className="mt-4" /></div> : null}
  </div>;
}

export function DeleteSearch({ searchId, name, fresh, email }: { searchId: string; name: string; fresh: boolean; email: string }) {
  const router = useRouter();
  const [confirmation, setConfirmation] = useState("");
  const [mutationId, setMutationId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  if (!fresh || needsSignIn) return <DeletionSignIn searchId={searchId} email={email} />;
  return <ConfirmDialog
    title={copy.title(name)}
    confirmLabel={copy.deleteSearch}
    trigger={<Button variant="destructive" className="border border-line-strong">{copy.deleteSearch}</Button>}
    onOpenChange={open => { if (open) { setError(null); setMutationId(id => id ?? crypto.randomUUID()); } }}
    body={<>
      <span>{copy.body}</span>
      <span className="mt-4 block"><Label htmlFor="delete-search-confirmation">{copy.confirmation}</Label><span className="mt-1 block font-semibold break-words text-ink">{name}</span>
        <Input ref={field} id="delete-search-confirmation" className="mt-2" value={confirmation} autoComplete="off" spellCheck={false} onChange={event => setConfirmation(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? "delete-search-error" : undefined} />
      </span>
      {error ? <span id="delete-search-error" role="alert" className="mt-3 block text-no-text">{error}</span> : null}
    </>}
    onConfirm={async () => {
      setError(null);
      let result;
      try { result = await scheduleSearchDeletionAction(searchId, confirmation, mutationId ?? crypto.randomUUID()); }
      catch (failure) { setError(copy.fallbackError); field.current?.focus(); throw failure; }
      if (!result.ok) {
        const message = deletionError(result.code);
        setError(message);
        if (result.code === "undone") setMutationId(crypto.randomUUID());
        if (result.code === "reauth_required" || result.code === "unauthenticated") setNeedsSignIn(true);
        else field.current?.focus();
        throw new Error(message);
      }
      router.refresh();
    }}
  />;
}

export function UndoSearchDeletion({ searchId, fresh, email }: { searchId: string; fresh: boolean; email: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const wasPending = useRef(false);
  useEffect(() => { if (wasPending.current && !pending && error) alert.current?.focus(); wasPending.current = pending; }, [pending, error]);
  if (!fresh || needsSignIn) return <DeletionSignIn searchId={searchId} email={email} />;
  return <div className="mt-4">
    <Button variant="secondary" pending={pending} onClick={() => start(async () => {
      setError(null);
      try {
        const result = await undoSearchDeletionAction(searchId);
        if (!result.ok) {
          setError(deletionError(result.code));
          if (result.code === "reauth_required" || result.code === "unauthenticated") setNeedsSignIn(true);
          return;
        }
        toast.success(copy.cancelled);
        router.replace(`/s/${searchId}/settings?deletion=cancelled#delete-search`);
        router.refresh();
      } catch { setError(copy.fallbackError); }
    })}>{copy.undo}</Button>
    {error ? <p ref={alert} tabIndex={-1} role="alert" className="mt-3 text-sm text-no-text">{error}</p> : null}
  </div>;
}
