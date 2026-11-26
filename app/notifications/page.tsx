import { eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/realti/site-header";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { notificationCopy as copy, reminderCopy } from "@/lib/copy/notifications";
import { getDb } from "@/lib/db/client";
import { notificationUsers } from "@/lib/db/schema";
import { resumeOptionalEmailAction, stopOptionalEmailAction } from "./actions";
import { getReminderView, type ReminderView } from "@/lib/notifications/reminder-view";
import { ReminderPreferencesForm } from "./reminder-preferences-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email preferences · Realti" };

export default async function EmailPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[]; searchId?: string | string[] }>;
}) {
  const { status, searchId } = await searchParams;
  const selected = typeof searchId === "string" ? searchId : null;
  const session = await getSession();
  const destination = selected ? `/notifications?searchId=${encodeURIComponent(selected)}` : "/notifications";
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent(destination)}`);
  const [state] = await getDb().select({ stopAll: notificationUsers.stopAll }).from(notificationUsers)
    .where(eq(notificationUsers.userId, session.user.id));
  const stopped = state?.stopAll ?? false;
  let view: ReminderView | null = null;
  let failed = false;
  if (selected) {
    try { view = await getReminderView(session.user.id, selected); }
    catch { failed = true; }
  }
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };

  return (
    <div className="min-h-dvh">
      <SiteHeader user={user} />
      <main className="mx-auto w-full max-w-[1280px] px-4 pb-10 lg:px-8 lg:pt-4 lg:pb-16">
        <div className="max-w-2xl [overflow-wrap:anywhere]">
          <Link href="/account" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control pr-3 pl-1 text-[15px] font-semibold text-brand transition-colors duration-150 hover:bg-brand-tint">
            <ChevronLeft aria-hidden="true" className="size-5" />
            {reminderCopy.account}
          </Link>
          <h1 className="mt-1 font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">{copy.preferencesTitle}</h1>
          {view ? <section aria-labelledby="search-reminders-title" className="mt-5 rounded-card border border-line bg-surface p-[18px]">
            <h2 id="search-reminders-title" className="font-display text-[19px] font-bold text-ink">{view.household ? reminderCopy.title : reminderCopy.dealTitle}</h2>
            <p className="mt-3 text-sm text-ink">{view.reminders ? reminderCopy.enabled : reminderCopy.off}</p>
            {view.service !== "available" ? <p className="mt-2 text-sm text-muted">{view.service === "delayed" ? reminderCopy.delayed : copy.unavailableDelivery}</p> : null}
            {view.deliveryStopped ? <p className="mt-2 text-sm text-muted">{copy.suppressed}</p> : null}
            <ReminderPreferencesForm key={`${view.searchId}:${view.stopAll}`} searchId={view.searchId} reminders={view.reminders} copies={view.copies} canCopy={view.canCopy} remindersAllowed={view.remindersAllowed} stopAll={view.stopAll} />
            {view.remindersAllowed ? <>
              <h3 className="mt-6 text-base font-semibold text-ink">{reminderCopy.datesTitle}</h3>
              {view.steps.length ? <ul className="mt-3 divide-y divide-line">{view.steps.map(step => <li key={step.id} className="py-4 text-sm text-ink">
                <p className="font-semibold">{step.title}</p>
                <p className="mt-1"><time dateTime={step.dueOn}>{new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${step.dueOn}T12:00:00Z`))}</time></p>
                {step.needsOwner ? <p className="mt-2">{reminderCopy.needsOwner}</p> : null}
                {step.canEnable ? <p className="mt-2">{reminderCopy.canEnable}</p> : null}
                <p className="mt-2 text-muted">{step.personal === "delivery_stopped" ? copy.suppressed : step.personal === "time_zone_missing" ? reminderCopy.timeZoneMissing : step.personal === "eligible" ? reminderCopy.eligible : step.personal === "not_recipient" ? reminderCopy.notRecipient : reminderCopy.off}</p>
                {!step.zone && step.personal !== "time_zone_missing" ? <p className="mt-2 text-muted">{reminderCopy.dateZoneMissing}</p> : null}
                {step.zone ? <p className="mt-2 text-muted">{step.zone}</p> : null}
                {step.cutoff ? <p className="mt-2 text-muted"><time dateTime={step.cutoff}>{new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "long", timeZone: step.zone ?? "UTC" }).format(new Date(step.cutoff))}</time></p> : null}
                {step.outcome !== "none" ? <p className="mt-2 text-muted">{step.outcome === "accepted" ? reminderCopy.accepted : step.outcome === "delivered" ? reminderCopy.delivered : reminderCopy.notSent}</p> : null}
              </li>)}</ul> : <p className="mt-2 text-sm text-muted">{reminderCopy.empty}</p>}
              {view.household ? <Link href={`/s/${view.searchId}/plan`} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{reminderCopy.viewPlan}</Link> : null}
            </> : null}
          </section> : selected ? <p role="alert" className="mt-5 text-sm text-no-text">{failed ? reminderCopy.unavailable : reminderCopy.inaccessible}</p> : null}
          <section aria-label={copy.optionalTitle} className="mt-5 rounded-card border border-line bg-surface p-[18px] lg:mt-6">
            <h2 className="font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink">{copy.optionalTitle}</h2>
            <p className="mt-3 text-[15px] text-ink">{stopped ? copy.allStopped : copy.resumeHelp}</p>
            <p className="mt-2 text-sm text-muted">{copy.separateMail}</p>
            <form action={stopped ? resumeOptionalEmailAction : stopOptionalEmailAction} noValidate className="mt-4">
              <Button type="submit" variant="secondary" className="h-auto min-h-11 max-w-full cursor-pointer whitespace-normal py-2 text-left active:bg-chip">
                {stopped ? copy.resume : copy.stopAll}
              </Button>
            </form>
            {status === "updated" ? <p role="status" className="mt-3 text-sm text-ink">{copy.stopped}</p> : null}
            {status === "error" ? <p role="alert" className="mt-3 text-sm text-no-text">{copy.unavailable}</p> : null}
          </section>
        </div>
      </main>
    </div>
  );
}
