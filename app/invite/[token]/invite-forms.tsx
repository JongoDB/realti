"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { CodeForm } from "@/components/realti/code-form";
import { Button } from "@/components/ui/button";
import { inviteCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import {
  acceptInviteAction,
  sendInviteMagicLinkAction,
  signOutOfInviteAction,
  verifyInviteCodeAction,
  type AcceptResult,
  type SendInviteLinkResult,
} from "./actions";

function Submit({ children, variant = "primary" }: { children: string; variant?: "primary" | "secondary" }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" variant={variant} pending={pending} className="w-full">
      {children}
    </Button>
  );
}

// Accept, for a session whose email matches the invite.
export function AcceptForm({ token }: { token: string }) {
  const [result, action, pending] = useActionState<AcceptResult | null, FormData>(acceptInviteAction, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {result ? (
        <p role="alert" className="rounded-control bg-no-tint px-3 py-2 text-sm text-no-text">
          {errorMessage(result.code)}
        </p>
      ) : null}
      <Button type="submit" size="lg" pending={pending} className="w-full">
        {inviteCopy.accept}
      </Button>
    </form>
  );
}

// The magic link for a guest with no session. It goes to the invited address only.
export function SendLinkForm({ token }: { token: string }) {
  const [result, action, pending] = useActionState<SendInviteLinkResult | null, FormData>(
    (_previous, form) => sendInviteMagicLinkAction(form), null,
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {result ? <p role="alert" className="text-sm text-no-text">{errorMessage(result.code, "retryAfter" in result ? result.retryAfter : undefined)}</p> : null}
      <Button type="submit" size="lg" pending={pending} className="w-full">{inviteCopy.sendLink}</Button>
    </form>
  );
}

// The code from the invite's sign-in email (docs/specs/sign-in-and-account.md § Invite). Only the
// token goes to the server, which signs in the invitation's own address.
export function InviteCodeForm({ token, className }: { token: string; className?: string }) {
  return <CodeForm verify={(code) => verifyInviteCodeAction(token, code)} className={className} />;
}

// Sign out, back to this invite with no session (docs/specs/shared-search.md § Auth and invites).
export function SignOutForm({ token }: { token: string }) {
  return (
    <form action={signOutOfInviteAction}>
      <input type="hidden" name="token" value={token} />
      <Submit>{inviteCopy.mismatch.signOut}</Submit>
    </form>
  );
}
