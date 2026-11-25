"use client";

import { MailCheck } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { CodeForm } from "@/components/realti/code-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { signInCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { signInAction, verifySignInCodeAction, type SignInResult } from "./actions";
import { PasskeySignIn } from "./passkey-sign-in";

export const pageTitle = "font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]";

// "Check your email": where the link and code went, the code field, the way back to the form, and
// Send a new email (docs/specs/sign-in-and-account.md § Check your email).
export function CheckEmail({ email, callbackUrl, onBack }: { email: string; callbackUrl: string; onBack: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Each new email remounts the code field, which clears it and its error.
  const [sends, setSends] = useState(0);
  // The form is gone, so focus would fall to the page: put it on the new heading.
  useEffect(() => title.current?.focus(), []);
  // The initiating action applies the same budgets and only successful sends reset the code form.
  const [, resend, resending] = useActionState(async (_previous: null, formData: FormData) => {
    const next = await signInAction(null, formData);
    if (next.ok) {
      toast(signInCopy.sentNew);
      setSends((count) => count + 1);
    } else {
      toast.error(errorMessage(next.code, next.retryAfter));
    }
    return null;
  }, null);
  return (
    <div>
      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-brand-tint text-brand">
        <MailCheck className="size-6" />
      </span>
      <h1 ref={title} tabIndex={-1} className={`mt-5 focus:outline-none ${pageTitle}`}>
        {signInCopy.checkTitle}
      </h1>
      <p className="mt-2 text-[15px] leading-[1.45] text-ink lg:text-base">
        {signInCopy.checkBody(email)}
      </p>
      <p className="mt-1 text-[15px] leading-[1.45] text-muted lg:text-base">{signInCopy.checkHint}</p>
      <CodeForm
        key={sends}
        verify={(code) => verifySignInCodeAction(email, code, callbackUrl)}
        className="mt-6"
      />
      <div className="mt-6 flex flex-col gap-2 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <Button variant="secondary" size="lg" onClick={onBack} className="w-full sm:w-auto">
          {signInCopy.differentEmail}
        </Button>
        <form action={resend}>
          <input type="hidden" name="email" value={email} />
          <input type="hidden" name="callbackUrl" value={callbackUrl} />
          <Button
            type="submit"
            variant="ghost"
            size="lg"
            pending={resending}
            className="w-full text-brand hover:bg-brand-tint hover:text-brand-strong sm:w-auto"
          >
            {signInCopy.sendNew}
          </Button>
        </form>
      </div>
    </div>
  );
}

// The sign-in form, then "Check your email" once a link is on its way. The address stays in the
// field after an error and when they come back to use a different email.
export function SignInForm({ callbackUrl, linkError }: { callbackUrl: string; linkError: string | null }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const [result, action, pending] = useActionState(async (previous: SignInResult | null, formData: FormData) => {
    const next = await signInAction(previous, formData);
    if (next.ok) {
      setSentTo(next.email);
      return null;
    }
    return next;
  }, null);

  if (sentTo) {
    return (
      <CheckEmail
        email={sentTo}
        callbackUrl={callbackUrl}
        onBack={() => {
          setSentTo(null);
          requestAnimationFrame(() => field.current?.focus());
        }}
      />
    );
  }

  const error = result && !result.ok ? errorMessage(result.code, result.retryAfter) : null;
  return (
    <div>
      <h1 className={pageTitle}>{signInCopy.title}</h1>
      <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">{signInCopy.lede}</p>
      {linkError ? (
        <p role="alert" className="mt-5 rounded-control bg-brand-tint px-3.5 py-2.5 text-[15px] font-medium text-brand">
          {linkError}
        </p>
      ) : null}
      <form action={action} noValidate className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">{signInCopy.email}</Label>
          <Input
            ref={field}
            id="email"
            name="email"
            type="email"
            inputMode="email"
            // "webauthn" lets the browser offer this site's passkeys in the field's autofill.
            autoComplete="email webauthn"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder={signInCopy.emailPlaceholder}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "email-error" : undefined}
            className="h-12"
          />
          {error ? (
            <p id="email-error" className="text-sm text-no-text">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" size="lg" pending={pending} className="w-full">
          {signInCopy.submit}
        </Button>
      </form>
      <PasskeySignIn callbackUrl={callbackUrl} />
    </div>
  );
}
