"use client";

import { MailCheck } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { signInAction, type SignInResult } from "./actions";

export const pageTitle = "font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]";

// "Check your email", where the link went, and the way back to the form.
export function CheckEmail({ email, onBack }: { email: string; onBack: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  // The form is gone, so focus would fall to the page: put it on the new heading.
  useEffect(() => title.current?.focus(), []);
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
      <Button variant="secondary" size="lg" onClick={onBack} className="mt-6 w-full sm:w-auto">
        {signInCopy.differentEmail}
      </Button>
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
        onBack={() => {
          setSentTo(null);
          requestAnimationFrame(() => field.current?.focus());
        }}
      />
    );
  }

  const error = result && !result.ok ? errorMessage(result.code) : null;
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
            autoComplete="email"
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
    </div>
  );
}
