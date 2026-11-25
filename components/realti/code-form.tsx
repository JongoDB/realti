"use client";

import { useActionState, useRef, useState, type ClipboardEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const codeLength = 6;

// What a code action hands back when it doesn't sign in. A null code is a failure that isn't the
// code's fault, and reads as the generic sentence.
export type CodeFailure = { ok: false; code: string | null; retryAfter?: number };

// Digits only, at most six: "482 913" and "482-913" both become "482913".
function digits(value: string) {
  return value.replace(/\D/g, "").slice(0, codeLength);
}

// The 6-digit code from the sign-in email (docs/specs/sign-in-and-account.md § Check your email).
// It submits itself when the sixth digit arrives, or with Sign in. A wrong or expired code is said
// under the field, and what was typed stays. Success never comes back: the action redirects.
export function CodeForm({ verify, className }: { verify: (code: string) => Promise<CodeFailure>; className?: string }) {
  const [code, setCode] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const [result, action, pending] = useActionState(
    (_previous: CodeFailure | null, formData: FormData) => verify(String(formData.get("code") ?? "")),
    null,
  );

  function change(raw: string) {
    const next = digits(raw);
    // The field has to hold the new code before the form reads it.
    flushSync(() => setCode(next));
    if (next.length === codeLength && next !== code && !pending) form.current?.requestSubmit();
  }

  // maxlength would cut "482 913" to "482 91" before the spaces come out, so a paste is
  // stripped here first. A whole code replaces what's there, such as a wrong code that stayed.
  function paste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text");
    if (pasted.replace(/\D/g, "").length === codeLength) return change(pasted);
    const field = event.currentTarget;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    change(field.value.slice(0, start) + pasted + field.value.slice(end));
  }

  const error = result ? errorMessage(result.code, result.retryAfter) : null;
  return (
    <form ref={form} action={action} noValidate className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sign-in-code">{signInCopy.code}</Label>
        <Input
          id="sign-in-code"
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={codeLength}
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={code}
          onChange={(event) => change(event.target.value)}
          onPaste={paste}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "sign-in-code-error" : undefined}
          className="h-14 px-4 font-display text-[24px] font-semibold tracking-[0.32em] tabular-nums"
        />
        {error ? (
          <p id="sign-in-code-error" role="alert" className="text-sm text-no-text">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" size="lg" pending={pending} className="w-full">
        {signInCopy.codeSubmit}
      </Button>
    </form>
  );
}
