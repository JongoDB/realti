"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { notificationCopy, reminderCopy as copy } from "@/lib/copy/notifications";
import { saveReminderPreferencesAction } from "./actions";

type Props = { searchId: string; reminders: boolean; copies: boolean; canCopy: boolean; remindersAllowed: boolean; stopAll: boolean };
export function ReminderPreferencesForm(props: Props) {
  const router = useRouter();
  const [reminders, setReminders] = useState(props.reminders);
  const [copies, setCopies] = useState(props.copies);
  const error = useRef<HTMLParagraphElement>(null);
  const disabled = props.stopAll || !props.remindersAllowed;
  const [state, action, pending] = useActionState(async (_previous: { ok: boolean } | null, _data: FormData) => {
    void _data;
    try {
      const result = await saveReminderPreferencesAction(props.searchId, { reminders, copies: reminders && props.canCopy && copies });
      if (result.ok) router.refresh();
      return { ok: result.ok };
    } catch {
      return { ok: false };
    }
  }, null);
  useEffect(() => { if (state && !state.ok) error.current?.focus(); }, [state]);
  const prefix = `reminders-${props.searchId}`;
  return <form action={action} onReset={event => event.preventDefault()} className="mt-4 space-y-3" noValidate>
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control py-2 text-[15px] font-medium text-ink">
      <input id={prefix} name="reminders" type="checkbox" checked={reminders} disabled={disabled || pending} onChange={event => { setReminders(event.target.checked); if (!event.target.checked) setCopies(false); }} aria-describedby={`${prefix}-consent ${prefix}-batch`} className="mt-1 size-5 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
      <span>{copy.control}</span>
    </label>
    <p id={`${prefix}-consent`} className="text-sm leading-relaxed text-muted">{notificationCopy.reminderConsent}</p>
    <p id={`${prefix}-batch`} className="text-sm leading-relaxed text-muted">{copy.missedBatch}</p>
    {props.canCopy ? <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control py-2 text-[15px] text-ink">
      <input name="copies" type="checkbox" checked={copies} disabled={disabled || !reminders || pending} onChange={event => setCopies(event.target.checked)} className="mt-1 size-5 shrink-0 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
      <span>{copy.copies}</span>
    </label> : null}
    {disabled ? <p className="text-sm text-muted">{props.stopAll ? copy.stoppedHelp : copy.notAllowed}</p> : null}
    <Button type="submit" pending={pending} disabled={disabled} className="h-auto min-h-11 max-w-full cursor-pointer whitespace-normal py-2">{pending ? copy.saving : copy.save}</Button>
    <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-ink">{state?.ok && !pending ? copy.saved : ""}</p>
    {state && !state.ok ? <p ref={error} tabIndex={-1} role="alert" className="text-sm text-no-text">{notificationCopy.unavailable}</p> : null}
  </form>;
}
