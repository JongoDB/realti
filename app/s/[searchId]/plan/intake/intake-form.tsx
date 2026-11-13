"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LeaveGuard } from "@/components/realti/brief/leave-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { planCopy as copy } from "@/lib/copy/plan";
import { fieldText, fieldValue } from "@/lib/plans/action-input";
import type { readIntakeView } from "@/lib/plans/read";
import { AnswerField } from "./fields";
import { reportConfirmationAction, saveIntakeAction } from "./actions";

type View = Extract<Awaited<ReturnType<typeof readIntakeView>>, { household: true }>;
const message = (code: string) => code === "intake_unreadable" ? copy.unreadable : code === "intake_too_large" ? copy.tooMuch : code === "stale_revision" ? copy.stale : code === "stale_context" ? copy.contextStale : code === "validation" ? copy.invalid : copy.failed;
const eventDetails = (value: unknown) => {
  const event = value as { at?: string | null; zone?: string | null } | null;
  return { at: event?.at ?? "", zone: event?.zone ?? "" };
};

export function IntakeForm({ searchId, view }: { searchId: string; view: View }) {
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(view.fields.map(field => [field.key, fieldText(field, view.values[field.key])])));
  const [events, setEvents] = useState<Record<string, { at: string; zone: string }>>(() => Object.fromEntries(view.fields.filter(f => f.type === "event").map(field => [field.key, eventDetails(view.values[field.key])])));
  const [target, setTarget] = useState(view.targetMoveOn ?? "");
  const [revision, setRevision] = useState(view.revision);
  const dirty = useRef(new Set<string>());
  const [changes, setChanges] = useState(0);
  const mutationId = useRef<string | null>(null);
  const error = useRef<HTMLParagraphElement>(null);
  const valueFor = (field: View["fields"][number]) => values[field.key] ?? fieldText(field, view.values[field.key]);
  const eventFor = (field: View["fields"][number]) => events[field.key] ?? eventDetails(view.values[field.key]);
  const [state, action, pending] = useActionState(async (_previous: { ok: boolean; text: string } | null, data: FormData) => {
    mutationId.current ??= crypto.randomUUID();
    const answers = Object.fromEntries(view.fields.filter(field => dirty.current.has(field.key)).map(field => [field.key, fieldValue(field, valueFor(field), eventFor(field))]));
    let result;
    try { result = await saveIntakeAction(searchId, { mutationId: mutationId.current, expectedRevision: revision, answers, homeId: view.home?.id ?? null,
      ...(view.home ? { addressKey: view.home.addressKey } : {}), ...(dirty.current.has("targetMoveOn") ? { targetMoveOn: target || null } : {}),
    }); } catch { return { ok: false, text: copy.failed }; }
    if (!result.ok) return { ok: false, text: message(result.code) };
    setRevision(result.revision); dirty.current.clear(); setChanges(0); mutationId.current = null;
    if (data.get("continue") === "yes") router.push(view.home ? `/s/${searchId}/homes/${view.home.id}` : `/s/${searchId}`);
    return { ok: true, text: copy.saved };
  }, null);
  useEffect(() => { if (state && !state.ok) error.current?.focus(); }, [state]);
  const edit = (key: string) => { dirty.current.add(key); setChanges(dirty.current.size); mutationId.current = null; };
  return <>
    <LeaveGuard changes={changes} />
    <form action={action} onReset={event => event.preventDefault()} noValidate className="space-y-6">
      <fieldset disabled={pending} className="min-w-0 space-y-5">
        <legend className="mb-4 text-lg font-semibold">Purchase facts</legend>
        {view.fields.map(field => <div key={field.key} className="border-b border-line pb-5">
          <AnswerField field={field} value={valueFor(field)} setValue={value => { edit(field.key); setValues(old => ({ ...old, [field.key]: value })); }} prefix="intake" readOnly={field.key === "home.timeZone" || field.key.startsWith("taxAttestations.")} sourceId={`intake-${field.key}-source`}
            event={eventFor(field)} setEvent={value => { edit(field.key); setEvents(old => ({ ...old, [field.key]: value })); }} />
          <Source id={`intake-${field.key}-source`} text={view.sources[field.key]} date={view.sourceDates[field.key]} />
          {field.key === "home.timeZone" || field.key.startsWith("taxAttestations.") ? <a href={`#confirmation-${field.key}`} className="mt-2 inline-flex min-h-11 items-center text-sm text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" onClick={() => document.getElementById(`confirmation-${field.key}`)?.setAttribute("open", "")}>Record professional confirmation</a> : null}
        </div>)}
        <div className="space-y-2">
          <Label htmlFor="target-move">Preferred move date</Label>
          <Input id="target-move" type="date" value={target} onChange={e => { edit("targetMoveOn"); setTarget(e.target.value); }} aria-describedby="target-help" />
          <p id="target-help" className="text-sm text-muted">{copy.targetHelp}</p>
        </div>
      </fieldset>
      <p className="text-sm leading-relaxed text-muted">{copy.privacy}</p>
      <div className="min-h-6">
        {state ? <p ref={error} tabIndex={-1} role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-ink" : "text-sm text-no-text"}>{state.text}</p> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending}>Save facts</Button>
        <Button type="submit" name="continue" value="yes" variant="secondary" disabled={pending}>Save and continue</Button>
      </div>
    </form>
    <section aria-labelledby="professional-title" className="mt-8 border-t border-line pt-6">
      <h2 id="professional-title" className="text-lg font-semibold">Record professional confirmation</h2>
      <p className="mt-2 text-sm text-muted">Report an answer you confirmed with a professional. This records your report.</p>
      {view.fields.map(field => <details key={field.key} id={`confirmation-${field.key}`} className="mt-3 rounded-card border border-line bg-surface p-4">
        <summary className="min-h-11 cursor-pointer text-sm font-medium">Confirm {field.label}</summary>
        <ConfirmationForm field={field} searchId={searchId} view={view} revision={revision} saved={(next, answer, event) => { setRevision(next); setValues(old => ({ ...old, [field.key]: answer })); if (event) setEvents(old => ({ ...old, [field.key]: event })); dirty.current.delete(field.key); setChanges(dirty.current.size); mutationId.current = null; }} />
      </details>)}
    </section>
  </>;
}

function ConfirmationForm({ field, searchId, view, revision, saved }: { field: View["fields"][number]; searchId: string; view: View; revision: number; saved: (revision: number, value: string, event?: { at: string; zone: string }) => void }) {
  const [value, setValue] = useState(() => fieldText(field, view.values[field.key]));
  const [event, setEvent] = useState({ at: (view.values[field.key] as { at?: string })?.at ?? "", zone: (view.values[field.key] as { zone?: string })?.zone ?? "" });
  const [role, setRole] = useState<string>(field.key === "home.timeZone" ? "title" : field.askRole);
  const [date, setDate] = useState("");
  const [checked, setChecked] = useState(false);
  const mutationId = useRef<string | null>(null);
  const error = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState(async (_previous: { ok: boolean; text: string } | null) => {
    mutationId.current ??= crypto.randomUUID();
    let result;
    try { result = await reportConfirmationAction(searchId, { mutationId: mutationId.current, expectedRevision: revision,
      homeId: view.home?.id ?? null, ...(view.home ? { addressKey: view.home.addressKey } : {}),
      answers: { [field.key]: fieldValue(field, value, event) }, confirmation: { role, confirmedOn: date, statement: checked ? copy.confirmation : "" },
    }); } catch { return { ok: false, text: copy.failed }; }
    if (!result.ok) return { ok: false, text: message(result.code) };
    saved(result.revision, value, event); mutationId.current = null;
    return { ok: true, text: "Professional confirmation recorded" };
  }, null);
  useEffect(() => { if (state && !state.ok) error.current?.focus(); }, [state]);
  const change = () => { mutationId.current = null; };
  const prefix = `report-${field.key}`;
  const sourceId = `intake-${field.key}-source`;
  return <form action={action} onReset={event => event.preventDefault()} noValidate className="mt-4 space-y-4">
    <fieldset disabled={pending} className="min-w-0 space-y-4">
      <legend className="sr-only">Professional confirmation for {field.label}</legend>
      <AnswerField prefix={prefix} field={field} value={value} setValue={next => { change(); setValue(next); }} event={event} setEvent={next => { change(); setEvent(next); }} sourceId={sourceId} />
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-role`}>Professional role</Label>
        <select id={`${prefix}-role`} value={role} onChange={e => { change(); setRole(e.target.value); }} aria-describedby={sourceId} className="min-h-11 w-full rounded-control border border-line bg-surface px-3 text-base">
          {(field.key.startsWith("taxAttestations.") || field.key === "home.timeZone" ? ["title", "attorney"] : [field.askRole]).map(option => <option key={option} value={option}>{option === "title" ? "title company" : option}</option>)}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-date`}>Confirmed on</Label>
        <Input id={`${prefix}-date`} type="date" max={view.confirmationMaxOn} value={date} onChange={e => { change(); setDate(e.target.value); }} aria-describedby={sourceId} />
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-4 shrink-0 accent-brand" checked={checked} onChange={e => { change(); setChecked(e.target.checked); }} aria-describedby={sourceId} />{copy.confirmation}</label>
    </fieldset>
    {state ? <p ref={error} tabIndex={-1} role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm" : "text-sm text-no-text"}>{state.text}</p> : null}
    <Button type="submit" pending={pending}>Record professional confirmation</Button>
  </form>;
}


function Source({ id, text, date }: { id: string; text: string; date: string | null }) {
  const day = date?.slice(0, 10);
  return <p id={id} className="mt-2 text-xs text-muted">{day && text.endsWith(day) ? <>{text.slice(0, -day.length)}<time dateTime={date!}>{day}</time></> : text}</p>;
}
