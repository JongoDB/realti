import { CalendarX2, MailCheck, MailX, UserRoundX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AuthShell } from "@/components/realti/auth-shell";
import { emptyStateTitle } from "@/components/realti/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getSession } from "@/lib/auth";
import { inviteCopy, roleNames, shortDate, signInCopy } from "@/lib/copy/rest";
import { loadInvite, normalizeInviteToken } from "@/lib/invites";
import { AcceptForm, InviteCodeForm, SendLinkForm, SignOutForm } from "./invite-forms";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Invite · Realti" };

const card = "rounded-card border border-line bg-surface p-5 lg:p-7";
const title = "font-display text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-ink lg:text-[34px]";

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="mb-4 flex size-12 items-center justify-center rounded-full bg-chip text-muted">
      {children}
    </span>
  );
}

// A state with one sentence and one next step (canceled, expired). Its title is the size not found
// and the error pages use.
function Dead({ icon, heading, body, next }: { icon: ReactNode; heading: string; body: string; next: { label: string; href: string } }) {
  return (
    <AuthShell>
      <section className={card}>
        <Icon>{icon}</Icon>
        <h1 className={emptyStateTitle}>{heading}</h1>
        <p className="mt-2 text-[15px] leading-[1.45] text-muted lg:text-base">{body}</p>
        <Button asChild variant="secondary" size="lg" className="mt-6 w-full">
          <Link href={next.href}>{next.label}</Link>
        </Button>
      </section>
    </AuthShell>
  );
}

// The invite page (docs/specs/ui-overhaul.md § Invite; docs/specs/shared-search.md § Auth and
// invites). No session is needed to read it. Every state is a plain sentence; no code shows.
export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const [invite, session] = await Promise.all([loadInvite(token), getSession()]);
  const next = session
    ? { label: inviteCopy.toSearches, href: "/" }
    : { label: inviteCopy.signIn, href: "/login" };

  if (invite.state === "invite_revoked") {
    return <Dead icon={<MailX className="size-6" />} heading={inviteCopy.revoked.title} body={inviteCopy.revoked.body} next={next} />;
  }
  if (invite.state === "invite_expired") {
    return (
      <Dead icon={<CalendarX2 className="size-6" />} heading={inviteCopy.expired.title} body={inviteCopy.expired.body} next={next} />
    );
  }

  const normalized = normalizeInviteToken(token) ?? "";
  const sessionEmail = session?.user.email?.toLowerCase() ?? null;
  const inviter = invite.invitedBy;
  const role = (
    <div className="mt-4 rounded-control bg-ground p-3.5">
      <Badge variant="brand">{roleNames[invite.role]}</Badge>
      <p className="mt-2 text-sm leading-[1.45] text-muted">{inviteCopy.roleDescriptions[invite.role](inviter)}</p>
    </div>
  );

  if (!session && one(query.sent) === "1") {
    return (
      <AuthShell>
        <section>
          <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-brand-tint text-brand">
            <MailCheck className="size-6" />
          </span>
          <h1 className={`mt-5 ${title}`}>{signInCopy.checkTitle}</h1>
          <p className="mt-2 text-[15px] leading-[1.45] text-ink lg:text-base">{inviteCopy.sentBody(invite.email)}</p>
          <p className="mt-1 text-[15px] leading-[1.45] text-muted lg:text-base">{inviteCopy.sentHint}</p>
          <InviteCodeForm token={normalized} className="mt-6" />
          <div className="mt-6 border-t border-line pt-6">
            <Button asChild variant="secondary" size="lg" className="w-full sm:w-auto">
              <Link href={`/invite/${normalized}`}>{inviteCopy.sendAgain}</Link>
            </Button>
          </div>
        </section>
      </AuthShell>
    );
  }

  if (session && sessionEmail !== invite.email) {
    return (
      <AuthShell>
        <section className={card}>
          <Icon>
            <UserRoundX className="size-6" />
          </Icon>
          <h1 className={emptyStateTitle}>{inviteCopy.mismatch.title}</h1>
          <p className="mt-2 text-[15px] leading-[1.45] text-ink lg:text-base">
            {inviteCopy.mismatch.body(invite.email, session.user.email)}
          </p>
          <div className="mt-4 rounded-control bg-ground p-3.5">
            <p className="text-[15px] font-semibold text-ink">{invite.searchName}</p>
            <Badge variant="brand" className="mt-1.5">
              {roleNames[invite.role]}
            </Badge>
          </div>
          <p className="mt-4 text-sm text-muted">{inviteCopy.mismatch.hint}</p>
          <div className="mt-4">
            <SignOutForm token={normalized} />
          </div>
        </section>
      </AuthShell>
    );
  }

  const linkError = signInCopy.linkError(one(query.error));
  return (
    <AuthShell>
      <section className={card}>
        <h1 className={title}>{invite.searchName}</h1>
        <p className="mt-2 text-[15px] leading-[1.45] text-ink lg:text-base">{inviteCopy.invitedBy(inviter, invite.role)}</p>
        {role}
        {session ? (
          <>
            <p className="mt-5 mb-3 text-sm text-muted">{inviteCopy.signedInAs(session.user.email)}</p>
            <AcceptForm token={normalized} />
          </>
        ) : (
          <>
            {linkError ? (
              <p role="alert" className="mt-5 rounded-control bg-brand-tint px-3.5 py-2.5 text-[15px] font-medium text-brand">
                {linkError}
              </p>
            ) : null}
            <div className="mt-5 flex flex-col gap-1.5">
              <Label htmlFor="invite-email">{inviteCopy.invitedEmail}</Label>
              <Input
                id="invite-email"
                type="email"
                defaultValue={invite.email}
                readOnly
                aria-describedby="invite-email-help"
                className="bg-ground"
              />
              <p id="invite-email-help" className="text-[13px] text-muted">
                {inviteCopy.signInHint}
              </p>
            </div>
            <div className="mt-4">
              <SendLinkForm token={normalized} />
            </div>
          </>
        )}
        <p className="mt-4 text-[13px] text-muted">{inviteCopy.expires(shortDate(invite.expiresAt))}</p>
      </section>
    </AuthShell>
  );
}
