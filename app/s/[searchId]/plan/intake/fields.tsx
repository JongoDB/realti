"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import type { Field } from "@/lib/plans/read";

export function AnswerField({ field, value, setValue, prefix, event, setEvent, readOnly = false, sourceId }: {
  field: Field; value: string; setValue: (value: string) => void; prefix: string;
  event?: { at: string; zone: string }; setEvent?: (event: { at: string; zone: string }) => void;
  readOnly?: boolean;
  sourceId?: string;
}) {
  const id = `${prefix}-${field.key}`;
  const inputClass = "min-h-11 w-full rounded-control border border-line bg-surface px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
  const help = field.type === "money" ? "Enter whole cents. Leave blank if Not sure." : field.type === "event" ? "A reported planning input. This does not confirm signing, receipt, or a contract date." : "Leave blank if Not sure.";
  if (readOnly) return <div className="space-y-2">
    <Label htmlFor={id}>{field.label}</Label>
    <Input id={id} value={value} placeholder="Not sure" readOnly aria-describedby={sourceId} />
    <Button type="button" variant="secondary" onClick={() => setValue("")} disabled={value === ""} aria-describedby={sourceId}>Not sure</Button>
  </div>;
  if (field.type === "boolean") return (
    <fieldset>
      <legend className="text-sm font-semibold text-ink">{field.label}</legend>
      <div className="mt-2 flex flex-wrap gap-x-5">
        {[["yes", "Yes"], ["no", "No"], ["", "Not sure"]].map(([choice, label]) => (
          <label key={choice} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input type="radio" className="size-4 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" name={id} value={choice} checked={value === choice} onChange={() => setValue(choice)} aria-describedby={sourceId} />{label}
          </label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{field.label}</Label>
      {field.type === "enum" ? <select id={id} className={inputClass} value={value} onChange={e => setValue(e.target.value)} aria-describedby={sourceId}>
        <option value="">Not sure</option>
        {field.values?.filter(option => option !== "unknown").map(option => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}
      </select> : <Input id={id} type={field.type === "event" ? "date" : "text"} inputMode={field.type === "integer" || field.type === "money" ? "numeric" : undefined} value={value} maxLength={field.maxLength} onChange={e => setValue(e.target.value)} aria-describedby={[`${id}-help`, sourceId].filter(Boolean).join(" ")} />}
      {field.type !== "enum" ? <p className="text-xs text-muted" id={`${id}-help`}>{help}{field.min !== undefined ? ` Allowed: ${field.min}–${field.max}.` : ""}</p> : null}
      {field.type === "event" && setEvent ? <div className="space-y-2">
        <Label htmlFor={`${id}-at`}>UTC instant (optional)</Label>
        <Input id={`${id}-at`} placeholder="2026-11-12T15:00:00Z" value={event?.at ?? ""} onChange={e => setEvent({ zone: event?.zone ?? "", at: e.target.value })} aria-describedby={`${id}-help${sourceId ? ` ${sourceId}` : ""}`} />
        <Label htmlFor={`${id}-zone`}>Time zone (optional)</Label>
        <Input id={`${id}-zone`} placeholder="America/New_York" value={event?.zone ?? ""} onChange={e => setEvent({ at: event?.at ?? "", zone: e.target.value })} aria-describedby={`${id}-help${sourceId ? ` ${sourceId}` : ""}`} />
      </div> : null}
    </div>
  );
}
