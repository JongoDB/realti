"use client";

import { browserSupportsWebAuthnAutofill, WebAuthnAbortService } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useWebAuthnSupport } from "@/components/realti/use-webauthn";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { signInCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { passkeyFailure, type PasskeyError } from "@/lib/passkey-rules";

// The server keeps a sign-in challenge for 300 s, so a waiting autofill asks for a new one first.
const rearmMs = 4 * 60 * 1000;

type Failure = ReturnType<typeof passkeyFailure>;

// Passkey sign-in under the email form (docs/specs/sign-in-and-account.md § Sign in): an "or"
// divider and "Sign in with a passkey", hidden until the browser can use passkeys. Where the
// browser offers passkeys in the email field's autofill, a sign-in waits there from the start.
// Either way success goes to the callback the server accepted, never to a raw callbackUrl.
export function PasskeySignIn({ callbackUrl }: { callbackUrl: string }) {
  const supported = useWebAuthnSupport();
  const [failure, setFailure] = useState<Failure>(null);
  const [retryAfter, setRetryAfter] = useState<number | undefined>();
  const [pending, setPending] = useState(false);
  // True while the button's sign-in runs. Starting it aborts the waiting autofill sign-in, whose
  // error is then ignored, and nothing re-arms autofill until the button's sign-in is done.
  const buttonBusy = useRef(false);
  const rearm = useRef<() => void>(() => {});

  // A full page load, as an email link gives. The session cookie came from a fetch the router never
  // saw, so a client navigation could replay what it prefetched while signed out: the logo's "/"
  // is a redirect to /login, which left the button spinning until a reload.
  function goToCallback() {
    window.location.replace(callbackUrl);
  }
  // So the autofill effect runs once, not again when the callback changes.
  const autofillSignedIn = useEffectEvent(goToCallback);

  useEffect(() => {
    let stopped = false;
    let run = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Failures in a row, so a sign-in that keeps failing at once waits longer each time.
    let failures = 0;

    function schedule(ms: number) {
      clearTimeout(timer);
      timer = setTimeout(() => void arm(), ms);
    }

    async function arm() {
      // A hidden tab waits: its new challenge would replace the cookie that a sign-in in another
      // tab is using. It arms again when it's shown.
      if (stopped || buttonBusy.current || document.visibilityState === "hidden") return;
      const mine = ++run;
      // Re-arming starts a new sign-in, which aborts this one.
      schedule(rearmMs);
      const result = await authClient.signIn.passkey({ autoFill: true });
      // Signed in: the session cookie is set, so go even if a newer sign-in has started since.
      if (!result.error) {
        stopped = true;
        clearTimeout(timer);
        autofillSignedIn();
        return;
      }
      // Aborted by a newer autofill sign-in or by the button, or the form went away.
      if (stopped || mine !== run || buttonBusy.current) return;
      const next = passkeyFailure(result.error);
      if (next) {
        setFailure(next);
        setRetryAfter((result.error as PasskeyError).retryAfter);
      }
      failures += 1;
      schedule(Math.min(rearmMs, 1000 * 2 ** (failures - 1)));
    }

    function rearmNow() {
      failures = 0;
      void arm();
    }

    // Back in view, or back from the back-forward cache: the waiting challenge may have expired
    // while timers slept, or another tab may have replaced it.
    const onVisible = () => {
      if (document.visibilityState === "visible") rearm.current();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) rearm.current();
    };

    // Started a tick late, so Strict Mode's mount, unmount, and mount starts one sign-in, not two.
    // A browser without passkey autofill never arms it, after a button sign-in either.
    const start = setTimeout(() => {
      void browserSupportsWebAuthnAutofill().then((autofill) => {
        if (!autofill || stopped) return;
        rearm.current = rearmNow;
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("pageshow", onPageShow);
        void arm();
      });
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(start);
      clearTimeout(timer);
      rearm.current = () => {};
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
      // Ends a waiting autofill sign-in: its email field is going away.
      if (!buttonBusy.current) WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  async function signInWithPasskey() {
    if (buttonBusy.current) return;
    buttonBusy.current = true;
    setPending(true);
    setFailure(null);
    let result = await authClient.signIn.passkey();
    // An autofill sign-in whose challenge was still on its way when the button was used starts
    // late and aborts the button's. Nothing else aborts it, so try once more.
    if (result.error && "code" in result.error && result.error.code === "ERROR_CEREMONY_ABORTED") {
      result = await authClient.signIn.passkey();
    }
    buttonBusy.current = false;
    if (!result.error) {
      goToCallback();
      return;
    }
    setPending(false);
    setFailure(passkeyFailure(result.error));
    setRetryAfter((result.error as PasskeyError).retryAfter);
    rearm.current();
  }

  return (
    <div data-slot="passkey-sign-in" hidden={supported !== true} className="mt-5">
      <div className="flex items-center gap-3 text-sm text-muted">
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
        {signInCopy.or}
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
      </div>
      <Button
        type="button"
        variant="secondary"
        size="lg"
        pending={pending}
        onClick={() => void signInWithPasskey()}
        aria-describedby={failure ? "passkey-error" : undefined}
        className="mt-5 w-full"
      >
        {pending ? null : <KeyRound aria-hidden="true" className="size-[18px]" />}
        {signInCopy.passkey}
      </Button>
      {failure ? (
        <p id="passkey-error" role="alert" className="mt-2 text-sm text-no-text">
          {errorMessage(failure, retryAfter)}
        </p>
      ) : null}
    </div>
  );
}
