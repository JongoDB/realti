"use client";

import { AlertCircle, Mail, MoreHorizontal, Send, UserMinus, X } from "lucide-react";
import { useRef, useState, useTransition, type ComponentProps, type RefObject } from "react";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { peopleCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { removeMemberAction, resendInviteAction, revokeInviteAction } from "./actions";
import { usePeople } from "./people-state";

const menuRow = "h-11";
const dangerRow = "h-11 text-no-text data-[highlighted]:bg-no-tint";

// The menu trigger passes its handlers and state through asChild, so they go on the button.
function MoreButton({ label, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} className="-mr-2 shrink-0 text-muted" {...props}>
      <MoreHorizontal aria-hidden="true" className="size-5" />
    </Button>
  );
}

// A confirm opened from a menu item has no trigger to hand focus back to, so it would fall to the
// page. Send it back to the row's More button instead, once the dialog has let go of it.
function useConfirmFromMenu(): [boolean, (open: boolean) => void, RefObject<HTMLButtonElement | null>] {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) window.setTimeout(() => more.current?.focus(), 0);
  };
  return [open, change, more];
}

// The buyer's More menu on a member row: Remove, after a confirm.
export function MemberMenu({
  searchId,
  userId,
  name,
  searchName,
}: {
  searchId: string;
  userId: string;
  name: string;
  searchName: string;
}) {
  const [confirming, setConfirming, more] = useConfirmFromMenu();
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <MoreButton ref={more} label={peopleCopy.more(name)} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <DropdownMenuItem className={dangerRow} onSelect={() => setConfirming(true)}>
            <UserMinus aria-hidden="true" />
            {peopleCopy.remove}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={peopleCopy.removeTitle(name)}
        body={peopleCopy.removeBody(name, searchName)}
        confirmLabel={peopleCopy.removeConfirm}
        onConfirm={async () => {
          const result = await removeMemberAction(searchId, userId);
          if (!result.ok) {
            toast.error(errorMessage(result.code));
            throw new Error(result.code);
          }
          toast(peopleCopy.removed(name));
        }}
      />
    </>
  );
}

// A pending invite: the address, its role and expiry, and, when its email didn't go out, a
// warning with Resend. The buyer also gets Resend invite and Cancel invite in a More menu.
export function PendingInviteRow({
  searchId,
  invitationId,
  email,
  line,
  canManage,
}: {
  searchId: string;
  invitationId: string;
  email: string;
  line: string;
  canManage: boolean;
}) {
  const { undelivered, reportInvite } = usePeople();
  const [confirming, setConfirming, more] = useConfirmFromMenu();
  const [resending, startResend] = useTransition();
  const failed = undelivered.has(invitationId);

  const resend = () =>
    startResend(async () => {
      const result = await resendInviteAction(searchId, invitationId);
      if (result.ok) reportInvite(result);
      else toast.error(errorMessage(result.code));
    });

  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
        <Mail className="size-[18px]" />
      </span>
      <div className="min-h-10 min-w-0 flex-1 self-center">
        <p className="truncate text-[15px] leading-[1.3] font-semibold text-ink">{email}</p>
        <p className="text-[13px] leading-[1.3] text-muted">{line}</p>
        {failed ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-no-text">
              <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
              {peopleCopy.notDelivered}
            </p>
            {canManage ? (
              <Button variant="secondary" pending={resending} onClick={resend} className="px-3.5 text-sm">
                {peopleCopy.resend}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {canManage ? (
        <>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <MoreButton ref={more} label={peopleCopy.more(email)} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={8}>
              <DropdownMenuItem className={menuRow} onSelect={resend}>
                <Send aria-hidden="true" />
                {peopleCopy.resendInvite}
              </DropdownMenuItem>
              <DropdownMenuItem className={dangerRow} onSelect={() => setConfirming(true)}>
                <X aria-hidden="true" />
                {peopleCopy.cancelInvite}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={peopleCopy.cancelTitle(email)}
            body={peopleCopy.cancelBody}
            confirmLabel={peopleCopy.cancelInvite}
            cancelLabel={peopleCopy.keep}
            onConfirm={async () => {
              const result = await revokeInviteAction(searchId, invitationId);
              if (!result.ok) {
                toast.error(errorMessage(result.code));
                throw new Error(result.code);
              }
              toast(peopleCopy.canceled);
            }}
          />
        </>
      ) : null}
    </li>
  );
}
