import { eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/realti/site-header";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { digestCopy, notificationCopy as copy, reminderCopy } from "@/lib/copy/notifications";
import { planCopy } from "@/lib/copy/plan";
import { getDb } from "@/lib/db/client";
import { notificationUsers } from "@/lib/db/schema";
import { resumeOptionalEmailAction, stopOptionalEmailAction } from "./actions";
import { getDigestView, readNotificationScopes, type DigestView } from "@/lib/notifications/digest-view";
import { DigestPreferencesForm } from "./digest-preferences-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email preferences · Realti" };

function utcDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value));
}
function sourceHref(value: string | null) {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function Updates({ value }: { value: DigestView }) {
  return <section id="updates" aria-labelledby="updates-title" className="mt-5 rounded-card border border-line bg-surface p-[18px]">
    <h2 id="updates-title" className="font-display text-[19px] font-bold text-ink">{digestCopy.title}</h2>
    <p className="mt-2 text-sm text-muted">{value.coverage === "gap" ? digestCopy.gap : digestCopy.legacy}</p>
    <p className="mt-2 text-sm text-muted">{digestCopy.asOf}: <time dateTime={value.asOf}>{utcDate(value.asOf)}</time> {digestCopy.utc}</p>
    {value.feed.status === "error" ? <div className="mt-3 text-sm">
      <p role="alert" className="text-no-text">{digestCopy.loadError}</p>
      <Link href={`/notifications?searchId=${value.reminder.searchId}#updates`} className="inline-flex min-h-11 items-center font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{digestCopy.tryAgain}</Link>
    </div> : value.feed.status === "ready" ? value.feed.windows.map((window, index) => <section key={index} className="mt-5 border-t border-line pt-4">
      <h3 className="text-base font-semibold text-ink">{window.current ? digestCopy.currentWindow : digestCopy.weeklyWindow}</h3>
      <p className="mt-1 text-sm text-muted"><time dateTime={window.start}>{utcDate(window.start)}</time> – <time dateTime={window.end}>{utcDate(window.end)}</time> {digestCopy.utc}</p>
      {window.partial ? <p className="mt-2 text-sm text-muted">{digestCopy.partial}</p> : null}
      {window.entries.length ? <>
        <ul className="mt-3 grid gap-1 text-sm text-ink">{Object.entries(window.counts).filter(([, count]) => count > 0).map(([category, count]) => <li key={category}>{digestCopy.categories[category as keyof typeof digestCopy.categories]}: {count}</li>)}</ul>
        <ul className="mt-3 divide-y divide-line">{window.entries.map((entry, entryIndex) => <li key={entryIndex} className="py-4 text-sm text-ink">
          <h4 className="font-semibold">{entry.detail?.title ?? digestCopy.categories[entry.category]}</h4>
          <p className="mt-1 text-muted">{entry.category === "warnings" ? digestCopy.observed : digestCopy.changed}: <time dateTime={entry.occurredAt}>{utcDate(entry.occurredAt)}</time> {digestCopy.utc}</p>
          {entry.href ? <Link href={entry.href} className="inline-flex min-h-11 items-center font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{entry.category === "homes" || entry.category === "votes" || entry.category === "comments" ? digestCopy.openHome : digestCopy.openStep}</Link> : null}
          {entry.detail ? <div className="mt-2 grid gap-2 [overflow-wrap:anywhere]">
            <p>{digestCopy.planDate}: {entry.detail.dueOn ? <time dateTime={entry.detail.dueOn}>{new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${entry.detail.dueOn}T12:00Z`))}</time> : planCopy.notOnFile}</p>
            {entry.detail.warnings.length ? <ul className="grid gap-1">{entry.detail.warnings.map(warning => <li key={warning}>{digestCopy.warningLabels[warning]}</li>)}</ul> : null}
            <h5 className="mt-1 font-semibold">{digestCopy.source}</h5>
            {entry.detail.source.pin ? <p>{digestCopy.rulePin}: {entry.detail.source.pin.ruleId} · {entry.detail.source.pin.version}</p> : null}
            {entry.detail.source.status ? <p>{digestCopy.ruleStatus}: {entry.detail.source.status === "needs-re-check" ? digestCopy.warningLabels.needs_recheck : entry.detail.source.status}</p> : null}
            {entry.detail.source.documentTitle ? <p>{entry.detail.source.documentTitle}</p> : null}
            {entry.detail.source.available && entry.detail.source.quote ? <blockquote className="whitespace-pre-wrap border-l-2 border-line pl-3">{entry.detail.source.quote}</blockquote> : <p className="text-muted">{planCopy.sourceNotOnFile}</p>}
            {sourceHref(entry.detail.source.url) ? <a href={sourceHref(entry.detail.source.url)!} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center break-all text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{entry.detail.source.url}</a> : null}
            {entry.detail.source.locator ? <p className="text-muted">{entry.detail.source.locator}</p> : null}
            <p className="text-muted">{digestCopy.sourceAsOf}: {entry.detail.source.asOf ? <time dateTime={entry.detail.source.asOf}>{utcDate(entry.detail.source.asOf)}</time> : planCopy.notOnFile}</p>
            {entry.detail.source.verifiedAt ? <p className="text-muted">{digestCopy.verifiedAt}: <time dateTime={entry.detail.source.verifiedAt}>{utcDate(entry.detail.source.verifiedAt)}</time></p> : null}
            <p className="text-muted">{planCopy.ask(entry.detail.source.askRole)}</p>
            <p className="text-sm leading-relaxed text-muted">{planCopy.aiNotice}</p>
          </div> : null}
        </li>)}</ul>
      </> : <p className="mt-3 text-sm text-muted">{window.partial ? digestCopy.partialEmpty : digestCopy.empty}</p>}
    </section>) : null}
  </section>;
}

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
  let notifications: DigestView | null = null;
  let scopes: Awaited<ReturnType<typeof readNotificationScopes>> = [];
  let failed = false;
  if (selected) {
    try { notifications = await getDigestView(session.user.id, selected); }
    catch { failed = true; }
  } else {
    try { scopes = await readNotificationScopes(session.user.id); } catch { failed = true; }
  }
  const view = notifications?.reminder ?? null;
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
          {!selected ? <section aria-labelledby="updates-scope-title" className="mt-5 rounded-card border border-line bg-surface p-[18px]">
            <h2 id="updates-scope-title" className="font-display text-[19px] font-bold text-ink">{digestCopy.selectScope}</h2>
            {scopes.length ? <form action="/notifications" method="get" noValidate className="mt-3 grid grid-cols-1 gap-3">
              <label htmlFor="updates-scope" className="text-sm font-medium text-ink">{digestCopy.chooseScope}</label>
              {/* Native scope select: the platform owns its popup and keyboard behavior. */}
              <select name="searchId" id="updates-scope" defaultValue="" required className="min-h-11 w-full min-w-0 max-w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                <option value="" disabled>{digestCopy.chooseScope}</option>
                {scopes.map(scope => <option key={scope.searchId} value={scope.searchId}>{scope.label}</option>)}
              </select>
              <Button type="submit" className="h-auto min-h-11 w-fit max-w-full whitespace-normal py-2">{digestCopy.openUpdates}</Button>
            </form> : <p className="mt-3 text-sm text-muted" role={failed ? "alert" : undefined}>{failed ? digestCopy.scopeError : digestCopy.noScopes}</p>}
          </section> : null}
          {view ? <section aria-labelledby="search-reminders-title" className="mt-5 rounded-card border border-line bg-surface p-[18px]">
            <h2 id="search-reminders-title" className="font-display text-[19px] font-bold text-ink">{view.label}</h2>
            {view.remindersAllowed ? <p className="mt-3 text-sm text-ink">{view.reminders ? reminderCopy.enabled : reminderCopy.off}</p> : null}
            {view.remindersAllowed && view.service !== "available" ? <p className="mt-2 text-sm text-muted">{view.service === "delayed" ? reminderCopy.delayed : copy.unavailableDelivery}</p> : null}
            <p className="mt-3 text-sm text-ink">{notifications!.digest ? digestCopy.enabled : digestCopy.off}</p>
            {notifications!.service !== "available" ? <p className="mt-2 text-sm text-muted">{notifications!.service === "delayed" ? digestCopy.delayed : digestCopy.unavailable}</p> : null}
            {view.deliveryStopped ? <p className="mt-2 text-sm text-muted">{copy.suppressed}</p> : null}
            <DigestPreferencesForm key={`${view.searchId}:${view.stopAll}`} searchId={view.searchId} reminders={view.reminders} digest={notifications!.digest} copies={view.copies} canCopy={view.canCopy} remindersAllowed={view.remindersAllowed} stopAll={view.stopAll} />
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
          {notifications ? <Updates value={notifications} /> : null}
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
