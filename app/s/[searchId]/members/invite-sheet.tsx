"use client";

import { UserPlus } from "lucide-react";
import { useActionState, useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { inviteRoles, peopleCopy, roleNames, type InviteRole } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { inviteAction, type InviteResult } from "./actions";
import { usePeople } from "./people-state";

type Sent = Extract<InviteResult, { ok: true }>;

type InviteFormState = {
  email: string;
  setEmail: (email: string) => void;
  role: InviteRole;
  setRole: (role: InviteRole) => void;
  result: InviteResult | null;
  action: (formData: FormData) => void;
  pending: boolean;
};

function isInviteRole(value: string): value is InviteRole {
  return (inviteRoles as readonly string[]).includes(value);
}

// The form's values and its last result. Kept above SheetContent by the sheet, so an error or a
// phone rotation (which swaps the drawer for the dialog) keeps what was typed.
function useInviteForm(onSent: (result: Sent) => void, initialRole: InviteRole = "partner"): InviteFormState {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>(initialRole);
  const [result, action, pending] = useActionState(async (previous: InviteResult | null, formData: FormData) => {
    const next = await inviteAction(previous, formData);
    if (!next.ok) return next;
    setEmail("");
    setRole("partner");
    onSent(next);
    return null;
  }, null);
  return { email, setEmail, role, setRole, result, action, pending };
}

function InviteFields({ searchId, form }: { searchId: string; form: InviteFormState }) {
  const failed = form.result && !form.result.ok ? form.result : null;
  const emailError = failed?.field === "email" ? errorMessage(failed.code) : null;
  const roleError = failed?.field === "role" ? errorMessage(failed.code) : null;
  const formError = failed && !failed.field ? errorMessage(failed.code) : null;
  return (
    <form action={form.action} noValidate className="flex min-h-0 flex-1 flex-col">
      <input type="hidden" name="searchId" value={searchId} />
      <input type="hidden" name="role" value={form.role} />
      <div className="flex flex-col gap-5 px-5 pt-2 md:px-0">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-email">{peopleCopy.sheet.email}</Label>
          <Input
            id="invite-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            placeholder={peopleCopy.sheet.emailPlaceholder}
            value={form.email}
            onChange={(event) => form.setEmail(event.target.value)}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? "invite-email-error" : undefined}
          />
          {emailError ? (
            <p id="invite-email-error" className="text-sm text-no-text">
              {emailError}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="text-sm font-semibold text-ink">
            {peopleCopy.sheet.role}
          </span>
          <Segmented
            aria-label={peopleCopy.sheet.role}
            aria-describedby="invite-role-description"
            value={form.role}
            onValueChange={(next) => {
              if (isInviteRole(next)) form.setRole(next);
            }}
          >
            {inviteRoles.map((role) => (
              <SegmentedItem key={role} value={role} data-value={role}>
                {roleNames[role]}
              </SegmentedItem>
            ))}
          </Segmented>
          <p id="invite-role-description" aria-live="polite" className="text-sm text-muted">
            {peopleCopy.roleDescriptions[form.role]}
          </p>
          {roleError ? <p className="text-sm text-no-text">{roleError}</p> : null}
        </div>
        {formError ? (
          <p role="alert" className="rounded-control bg-no-tint px-3 py-2 text-sm text-no-text">
            {formError}
          </p>
        ) : null}
      </div>
      <SheetFooter className="md:mt-6">
        <Button type="submit" size="lg" pending={form.pending} className="w-full md:w-auto">
          {peopleCopy.sheet.send}
        </Button>
      </SheetFooter>
    </form>
  );
}

function OwnInviteForm({ searchId, onSent }: { searchId: string; onSent: (result: Sent) => void }) {
  const form = useInviteForm(onSent);
  return <InviteFields searchId={searchId} form={form} />;
}

// Email, a role (Partner, Family/friend, Realtor) with what that role can see, and Send invite.
export function InviteForm({
  searchId,
  onSent,
  form,
}: {
  searchId: string;
  searchName: string;
  onSent: (result: Sent) => void;
  form?: InviteFormState;
}) {
  return form ? <InviteFields searchId={searchId} form={form} /> : <OwnInviteForm searchId={searchId} onSent={onSent} />;
}

// The buyer's Invite button and its sheet (docs/specs/ui-overhaul.md § People). openWith (from
// ?invite=<role>) opens it on that role, and the param leaves the URL so a reload or Back doesn't
// open it again.
export function InviteSheet({
  searchId,
  searchName,
  openWith = null,
}: {
  searchId: string;
  searchName: string;
  openWith?: InviteRole | null;
}) {
  const [open, setOpen] = useState(openWith != null);
  const { reportInvite } = usePeople();
  const form = useInviteForm((result) => {
    setOpen(false);
    reportInvite(result);
  }, openWith ?? undefined);
  // A layout effect, so the URL is clean before the open sheet adds its own history entry.
  useLayoutEffect(() => {
    if (!openWith) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("invite")) return;
    url.searchParams.delete("invite");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [openWith]);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button className="shrink-0">
          <UserPlus aria-hidden="true" className="size-[18px]" />
          {peopleCopy.invite}
        </Button>
      </SheetTrigger>
      <SheetContent className="md:max-w-md">
        <SheetHeader>
          <SheetTitle>{peopleCopy.sheet.title}</SheetTitle>
          <SheetDescription>{peopleCopy.sheet.description(searchName)}</SheetDescription>
        </SheetHeader>
        <InviteForm searchId={searchId} searchName={searchName} onSent={() => {}} form={form} />
      </SheetContent>
    </Sheet>
  );
}
