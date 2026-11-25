"use client";

import { postNativeMessage } from "@/lib/native/client";
import { KeyRound, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type RefObject } from "react";
import { CodeForm } from "@/components/realti/code-form";
import { rememberPasskeyAdded } from "@/components/realti/passkey-offer";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { useWebAuthnSupport } from "@/components/realti/use-webauthn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { authClient } from "@/lib/auth-client";
import { accountCopy, signInCopy } from "@/lib/copy/rest";
import { errorMessage, fallbackErrorMessage } from "@/lib/errors";
import { passkeyAlreadyAdded, passkeyCancelled } from "@/lib/passkey-rules";
import { authLimitCode } from "@/lib/native/sign-in-errors";
import {
  confirmWithCodeAction,
  removePasskeyAction,
  renamePasskeyAction,
  sendConfirmCodeAction,
} from "./actions";

// A row as the page hands it over: the label and the date worked out on the server, so they match
// after hydration. Never the passkey's public key or credential id.
export type PasskeyRow = { id: string; label: string; added: string | null; synced: boolean };

const copy = accountCopy.passkeys;
const sectionTitle = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink outline-none";
const card = "mt-3 rounded-card border border-line bg-surface";
const menuRow = "h-11";
const dangerRow = "h-11 text-no-text data-[highlighted]:bg-no-tint";

// Rename: one field, 1 to 60 characters once trimmed. It keeps what was typed when that doesn't
// pass, and closes with a toast when it does. Each opening mounts it afresh (see PasskeyItem), so
// the field starts from the passkey's current name.
function RenameSheet({
  passkey,
  open,
  onOpenChange,
}: {
  passkey: PasskeyRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const [name, setName] = useState(passkey.label);
  const [invalid, setInvalid] = useState(false);
  const [pending, start] = useTransition();

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    start(async () => {
      const result = await renamePasskeyAction(passkey.id, name);
      if (!result.ok) {
        if (result.code === "validation") {
          setInvalid(true);
          return;
        }
        toast.error(errorMessage(result.code));
        onOpenChange(false);
        return;
      }
      toast(copy.renamed);
      onOpenChange(false);
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="md:max-w-md" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{copy.renameTitle}</SheetTitle>
        </SheetHeader>
        <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-1.5 px-5 pt-2 md:px-0">
            <Label htmlFor={`${id}-name`}>{copy.nameLabel}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              enterKeyHint="done"
              aria-invalid={invalid ? true : undefined}
              aria-describedby={invalid ? `${id}-error` : undefined}
            />
            {invalid ? (
              <p id={`${id}-error`} className="text-sm text-no-text">
                {errorMessage("validation")}
              </p>
            ) : null}
          </div>
          <SheetFooter className="md:mt-6">
            <Button type="submit" size="lg" pending={pending} className="w-full md:w-auto">
              {copy.save}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function PasskeyItem({ passkey, onRemoved }: { passkey: PasskeyRow; onRemoved: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [renames, setRenames] = useState(0);
  const [removing, setRemoving] = useState(false);
  const removed = useRef(false);
  const more = useRef<HTMLButtonElement>(null);

  // The sheet and the confirm open from a menu item, so they have no trigger to hand focus back
  // to: send it to the row's More button once they've let go of it.
  const renameOpenChange = (open: boolean) => {
    setRenaming(open);
    if (!open) window.setTimeout(() => more.current?.focus(), 0);
  };

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
        <KeyRound className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-[1.3] font-semibold break-words text-ink">{passkey.label}</p>
        {passkey.added || passkey.synced ? (
          // Each part wraps whole: "Added Oct 2 ·" over "Syncs across your devices" on a phone.
          <p className="mt-0.5 text-[13px] leading-[1.3] text-muted">
            {passkey.added ? <span className="whitespace-nowrap">{passkey.added}</span> : null}
            {passkey.added && passkey.synced ? " · " : null}
            {passkey.synced ? <span className="whitespace-nowrap">{copy.synced}</span> : null}
          </p>
        ) : null}
      </div>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button ref={more} variant="ghost" size="icon" aria-label={copy.more(passkey.label)} className="-mr-2 shrink-0 text-muted">
            <MoreHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <DropdownMenuItem
            className={menuRow}
            onSelect={() => {
              setRenames((count) => count + 1);
              setRenaming(true);
            }}
          >
            <Pencil aria-hidden="true" />
            {copy.rename}
          </DropdownMenuItem>
          <DropdownMenuItem className={dangerRow} onSelect={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            {copy.remove}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameSheet key={renames} passkey={passkey} open={renaming} onOpenChange={renameOpenChange} />
      <ConfirmDialog
        open={removing}
        onOpenChange={(open) => {
          setRemoving(open);
          // A removed row takes its More button with it, so focus goes to the section's heading.
          if (!open) window.setTimeout(() => (removed.current ? onRemoved() : more.current?.focus()), 0);
        }}
        title={copy.removeTitle}
        body={copy.removeBody}
        confirmLabel={copy.remove}
        onConfirm={async () => {
          const result = await removePasskeyAction(passkey.id);
          if (!result.ok) {
            toast.error(errorMessage(result.code));
            throw new Error(result.code);
          }
          toast(copy.removed);
          removed.current = true;
        }}
      />
    </li>
  );
}

// Confirm it's you: a session older than 24 hours can't add a passkey, so it signs in again with
// the code from the usual sign-in email first (docs/specs/sign-in-and-account.md § Account page
// › Passkeys). The code field shows once an email is on its way; Email me a code sends another.
function ConfirmItsYou({ email }: { email: string }) {
  const [sends, setSends] = useState(0);
  const [sending, start] = useTransition();

  const send = () =>
    start(async () => {
      const result = await sendConfirmCodeAction();
      if (!result.ok) {
        toast.error(errorMessage(result.code, result.retryAfter));
        return;
      }
      setSends((count) => count + 1);
    });

  // Each email remounts the code field, which clears it and its error; the field takes focus.
  useEffect(() => {
    if (sends > 0) document.getElementById("sign-in-code")?.focus();
  }, [sends]);

  return (
    <div className={`${card} p-[18px]`}>
      <h3 className="text-[15px] leading-[1.3] font-semibold text-ink">{copy.confirmTitle}</h3>
      <p className="mt-1 text-[15px] leading-[1.45] text-muted">{copy.confirmBody}</p>
      <Button variant="secondary" pending={sending} onClick={send} className="mt-4">
        {copy.sendCode}
      </Button>
      {sends > 0 ? (
        <div className="mt-5 border-t border-line pt-5">
          <p className="text-[15px] leading-[1.45] text-ink">
            {signInCopy.checkBody(email)}
          </p>
          <CodeForm key={sends} verify={confirmWithCodeAction} className="mt-4" />
        </div>
      ) : null}
    </div>
  );
}

// Add a passkey, for a session from the last 24 hours. The browser names nothing: the server
// names the passkey for this browser. WebAuthn starts only from this click.
function AddPasskey({ fresh, email, shell }: { fresh: boolean; email: string; shell: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wasFresh = useRef(fresh);

  // Confirming with a code reloads the page with a fresh session: the code field is gone, so
  // focus goes to Add a passkey.
  useEffect(() => {
    if (fresh && !wasFresh.current) button.current?.focus();
    wasFresh.current = fresh;
  }, [fresh]);

  async function add() {
    setAdding(true);
    const result = await authClient.passkey.addPasskey();
    setAdding(false);
    if (!result.error) {
      // So the offer after an email sign-in doesn't ask this device again.
      rememberPasskeyAdded();
      toast(copy.addedToast);
      router.refresh();
      return;
    }
    // Cancelled, or this device already has one: the browser's prompt said so.
    if (passkeyCancelled(result.error) || passkeyAlreadyAdded(result.error)) return;
    // The session turned 24 hours old since the page loaded: show Confirm it's you.
    if ("code" in result.error && result.error.code === "SESSION_NOT_FRESH") {
      router.refresh();
      return;
    }
    const limit = authLimitCode("code" in result.error ? result.error.code : undefined);
    toast.error(limit ? errorMessage(limit, (result.error as { retryAfter?: number }).retryAfter) : fallbackErrorMessage);
  }

  if (shell) return <Button variant="secondary" onClick={() => { if (!postNativeMessage({ version: 1, type: "add-passkey" })) void add(); }} className="mt-3"><Plus aria-hidden="true" className="size-[18px]" />{copy.add}</Button>;

  return <BrowserPasskeyControl fresh={fresh} email={email} button={button} adding={adding} add={add} />;
}

// Kept separate so a shell never mounts the browser capability probe.
function BrowserPasskeyControl({ fresh, email, button, adding, add }: {
  fresh: boolean;
  email: string;
  button: RefObject<HTMLButtonElement | null>;
  adding: boolean;
  add: () => Promise<void>;
}) {
  const supported = useWebAuthnSupport();
  if (supported === false) return <p className="mt-3 text-[15px] text-muted">{copy.unsupported}</p>;
  return (
    <div data-slot="add-passkey" hidden={supported !== true}>
      {fresh ? (
        <Button ref={button} variant="secondary" pending={adding} onClick={() => void add()} className="mt-3">
          {adding ? null : <Plus aria-hidden="true" className="size-[18px]" />}
          {copy.add}
        </Button>
      ) : (
        <ConfirmItsYou email={email} />
      )}
    </div>
  );
}

// Passkeys (docs/specs/sign-in-and-account.md § Account page › Passkeys), newest first. Removing
// one drops its row, so focus goes back to the heading.
export function PasskeyList({ passkeys, fresh, email, shell = false }: { passkeys: PasskeyRow[]; fresh: boolean; email: string; shell?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-labelledby="account-passkeys">
      <h2 id="account-passkeys" ref={heading} tabIndex={-1} className={sectionTitle}>
        {copy.title}
      </h2>
      <p className="mt-1.5 text-[15px] leading-[1.45] text-muted">{copy.helper}</p>
      {passkeys.length > 0 ? (
        <ul className={`${card} divide-y divide-line overflow-hidden`}>
          {passkeys.map((passkey) => (
            <PasskeyItem key={passkey.id} passkey={passkey} onRemoved={() => heading.current?.focus()} />
          ))}
        </ul>
      ) : (
        <p className={`${card} px-4 py-4 text-[15px] text-muted`}>{copy.empty}</p>
      )}
      <AddPasskey fresh={fresh} email={email} shell={shell} />
    </section>
  );
}
