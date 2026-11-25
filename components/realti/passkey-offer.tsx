"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { authClient } from "@/lib/auth-client";
import { accountCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { authLimitCode } from "@/lib/native/sign-in-errors";
import {
  lastLoginMethod,
  offerAfterSignIn,
  offerDue,
  passkeyAlreadyAdded,
  passkeyCancelled,
  passkeyOfferAdded,
  passkeyOfferKey,
} from "@/lib/passkey-rules";

const copy = accountCopy.offer;

// At most once per page load. The switcher and the /s layout each mount an offer, and a client
// navigation between them keeps this module, so only a reload offers again.
let offeredThisLoad = false;

// Storage can throw (Safari's private mode, blocked site data). Reading nothing means "offer".
function readStored() {
  try {
    return window.localStorage.getItem(passkeyOfferKey);
  } catch {
    return null;
  }
}

function store(value: string) {
  try {
    window.localStorage.setItem(passkeyOfferKey, value);
  } catch {}
}

// This device has a passkey now, from the offer or the Account page: stop offering one.
export function rememberPasskeyAdded() {
  store(passkeyOfferAdded);
}

// A built-in authenticator that checks who's there: Face ID, Touch ID, Windows Hello, or a
// phone's screen lock.
async function platformAuthenticator() {
  try {
    return (
      typeof window.PublicKeyCredential === "function" &&
      (await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
    );
  } catch {
    return false;
  }
}

function anotherSheetOpen() {
  return document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') !== null;
}

// The passkey offer after an email sign-in (docs/specs/sign-in-and-account.md § Passkey offer),
// mounted once in the app frame: the switcher and every /s page. It opens when the last sign-in
// was by email link or code, this device has a built-in authenticator, it wasn't added or put off
// in the last 30 days, and no other sheet or dialog is open. It also waits for a session from the
// last 24 hours (`fresh`): an older one can't add a passkey until it confirms on /account, and the
// last-login cookie outlives it by weeks.
export function PasskeyOffer({ fresh }: { fresh: boolean }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (offeredThisLoad || !fresh) return;
    let cancelled = false;
    void (async () => {
      if (!offerAfterSignIn(lastLoginMethod(document.cookie))) return;
      if (!offerDue(readStored(), Date.now())) return;
      if (!(await platformAuthenticator())) return;
      if (cancelled || offeredThisLoad || anotherSheetOpen()) return;
      offeredThisLoad = true;
      setOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [fresh]);

  // Not now, and closing the sheet any other way: ask again in 30 days.
  function notNow() {
    store(String(Date.now()));
    setOpen(false);
  }

  async function setUp() {
    setAdding(true);
    const result = await authClient.passkey.addPasskey();
    setAdding(false);
    if (!result.error) {
      rememberPasskeyAdded();
      toast(copy.added);
      setOpen(false);
      return;
    }
    // The browser said this device already has one for Realti.
    if (passkeyAlreadyAdded(result.error)) {
      rememberPasskeyAdded();
      setOpen(false);
      return;
    }
    // Cancelled in the browser's prompt: nothing stored, so the next page load offers again.
    if (passkeyCancelled(result.error)) {
      setOpen(false);
      return;
    }
    const limit = authLimitCode("code" in result.error ? result.error.code : undefined);
    toast.error(limit ? errorMessage(limit, (result.error as { retryAfter?: number }).retryAfter) : copy.failed);
    notNow();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // The browser's own prompt is up while adding; the sheet waits for it.
        if (next || adding) return;
        notNow();
      }}
    >
      <SheetContent className="md:max-w-md">
        <SheetHeader>
          <span aria-hidden="true" className="mb-2 flex size-12 items-center justify-center rounded-full bg-brand-tint text-brand">
            <KeyRound className="size-6" />
          </span>
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription>{copy.body}</SheetDescription>
        </SheetHeader>
        <SheetFooter className="sm:flex-row-reverse sm:justify-start md:mt-2">
          <Button size="lg" pending={adding} onClick={() => void setUp()} className="w-full md:w-auto">
            {copy.setUp}
          </Button>
          <Button variant="secondary" size="lg" onClick={notNow} disabled={adding} className="w-full md:w-auto">
            {copy.notNow}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
