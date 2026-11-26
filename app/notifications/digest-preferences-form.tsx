"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { digestCopy as copy, notificationCopy, reminderCopy } from "@/lib/copy/notifications";
import { saveNotificationPreferencesAction } from "./actions";

type Props = {
  searchId: string; reminders: boolean; digest: boolean; copies: boolean;
  canCopy: boolean; remindersAllowed: boolean; stopAll: boolean;
};

export function DigestPreferencesForm(props: Props) {
  const [reminders, setReminders] = useState(props.reminders);
  const [digest, setDigest] = useState(props.digest);
  const [copies, setCopies] = useState(props.copies);
  const error = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState(async (_previous: { ok: boolean } | null, data: FormData) => {
    void data;
    try {
      const result = await saveNotificationPreferencesAction(props.searchId, {
        reminders: props.remindersAllowed && reminders, digest,
        copies: props.remindersAllowed && reminders && props.canCopy && copies,
      });
      return { ok: result.ok };
    } catch {
      return { ok: false };
    }
  }, null);
  useEffect(() => { if (state && !state.ok) error.current?.focus(); }, [state]);
  const prefix = `email-${props.searchId}`;
  return <form action={action} onReset={event => event.preventDefault()} className="mt-4 space-y-3" noValidate>
    {props.remindersAllowed ? <>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control py-2 text-[15px] font-medium text-ink">
        <input name="reminders" type="checkbox" checked={reminders} disabled={props.stopAll || pending}
          onChange={event => { setReminders(event.target.checked); if (!event.target.checked) setCopies(false); }}
          aria-describedby={`${prefix}-reminder-consent ${prefix}-batch`}
          className="mt-1 size-5 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
        <span>{reminderCopy.control}</span>
      </label>
      <p id={`${prefix}-reminder-consent`} className="text-sm leading-relaxed text-muted">{notificationCopy.reminderConsent}</p>
      <p id={`${prefix}-batch`} className="text-sm leading-relaxed text-muted">{reminderCopy.missedBatch}</p>
      {props.canCopy ? <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control py-2 text-[15px] text-ink">
        <input name="copies" type="checkbox" checked={copies} disabled={props.stopAll || !reminders || pending}
          onChange={event => setCopies(event.target.checked)}
          className="mt-1 size-5 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
        <span>{reminderCopy.copies}</span>
      </label> : null}
    </> : null}
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control py-2 text-[15px] font-medium text-ink">
      <input name="digest" type="checkbox" checked={digest} disabled={props.stopAll || pending}
        onChange={event => setDigest(event.target.checked)} aria-describedby={`${prefix}-digest-consent`}
        className="mt-1 size-5 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
      <span>{copy.control}</span>
    </label>
    <p id={`${prefix}-digest-consent`} className="text-sm leading-relaxed text-muted">{notificationCopy.digestConsent}</p>
    {props.stopAll ? <p className="text-sm text-muted">{copy.stoppedHelp}</p> : null}
    <Button type="submit" pending={pending} disabled={props.stopAll} className="h-auto min-h-11 max-w-full cursor-pointer whitespace-normal py-2">{pending ? copy.saving : copy.save}</Button>
    <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-ink">{state?.ok && !pending ? copy.saved : ""}</p>
    {state && !state.ok ? <p ref={error} tabIndex={-1} role="alert" className="text-sm text-no-text">{notificationCopy.unavailable}</p> : null}
  </form>;
}
