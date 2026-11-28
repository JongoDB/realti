"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { submitCorrectionAction } from "@/app/s/[searchId]/plan/correction-actions";
import { correctionCopy as copy } from "@/lib/copy/state-rules";
import { correctionCategories, correctionEnums, correctionFields, type CorrectionField } from "@/lib/state-rules/correction-fields";

export type CorrectionSourceOption = { sourceId: string; title: string; url: string };

const field = "min-h-11 w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-brand";
const fieldKeys = Object.keys(correctionFields) as CorrectionField[];

// The structured command input for the form's current choices. Blank optional parts are left out.
export function correctionInput(form: {
  pin: { ruleId: string; ruleVersion: string }; homeId?: string; category: string; field: CorrectionField;
  value: string; sourceId: string; locatorKind: "page" | "section"; locator: string;
}) {
  const kind = correctionFields[form.field];
  const proposed = !form.value.trim() || kind === "none" ? undefined
    : kind === "number" ? { type: "number" as const, value: Number(form.value) } : { type: kind, value: form.value };
  return {
    ...form.pin, ...(form.homeId ? { homeId: form.homeId } : {}), category: form.category, field: form.field,
    ...(proposed ? { value: proposed } : {}),
    ...(form.sourceId ? { sourceId: form.sourceId } : {}),
    ...(form.locator.trim() ? { locator: { kind: form.locatorKind, value: Number(form.locator) } } : {}),
  };
}

// The agent's structured "Suggest a correction" form on a previewed guide step. Only listed
// choices, a number or a date can be sent; there is no free-text field (docs/specs/state-rules.md).
export function SuggestCorrection({ searchId, pin, homeId, sources }: {
  searchId: string; pin: { ruleId: string; ruleVersion: string }; homeId?: string; sources: CorrectionSourceOption[];
}) {
  const id = useId();
  const [category, setCategory] = useState<(typeof correctionCategories)[number]>("wording");
  const [part, setPart] = useState<CorrectionField>("statement");
  const [value, setValue] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [locatorKind, setLocatorKind] = useState<"page" | "section">("page");
  const [locator, setLocator] = useState("");
  const [status, setStatus] = useState<{ kind: "sent" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const kind = correctionFields[part];

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    const input = correctionInput({ pin, homeId, category, field: part, value, sourceId, locatorKind, locator });
    setStatus(null);
    startTransition(async () => {
      let text: string, sent = false;
      try {
        const result = await submitCorrectionAction(searchId, input);
        sent = result.ok;
        text = result.ok ? result.message : copy.errors[result.code] ?? copy.errors.failed;
      } catch { text = copy.errors.failed; }
      setStatus({ kind: sent ? "sent" : "error", text });
      if (sent) { setValue(""); setSourceId(""); setLocator(""); }
      requestAnimationFrame(() => statusRef.current?.focus());
    });
  }

  return <details className="min-w-0 rounded-card border border-line p-4">
    <summary className="min-h-11 cursor-pointer font-semibold text-brand focus-visible:outline-2 focus-visible:outline-brand">{copy.title}</summary>
    <form className="mt-3 grid min-w-0 gap-3 text-sm" onSubmit={submit} aria-describedby={`${id}-instruction`}>
      <p id={`${id}-instruction`} className="text-muted">{copy.instruction}</p>
      <label className="grid gap-1" htmlFor={`${id}-category`}>{copy.category}
        <select id={`${id}-category`} className={field} value={category} onChange={event => setCategory(event.target.value as typeof category)}>
          {correctionCategories.map(key => <option key={key} value={key}>{copy.categories[key]}</option>)}
        </select>
      </label>
      <label className="grid gap-1" htmlFor={`${id}-field`}>{copy.field}
        <select id={`${id}-field`} className={field} value={part} onChange={event => { setPart(event.target.value as CorrectionField); setValue(""); }}>
          {fieldKeys.map(key => <option key={key} value={key}>{copy.fields[key]}</option>)}
        </select>
      </label>
      {kind !== "none" ? <label className="grid gap-1" htmlFor={`${id}-value`}>{copy.proposed}
        {kind === "enum" ? <select id={`${id}-value`} className={field} value={value} onChange={event => setValue(event.target.value)} aria-describedby={`${id}-value-help`}>
          <option value="">{copy.noSource}</option>
          {(correctionEnums[part] ?? []).map(option => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}
        </select> : <input id={`${id}-value`} className={field} type={kind === "date" ? "date" : "number"} inputMode={kind === "number" ? "decimal" : undefined} value={value} onChange={event => setValue(event.target.value)} aria-describedby={`${id}-value-help`} />}
        <span id={`${id}-value-help`} className="text-muted">{copy.proposedHelp}</span>
      </label> : null}
      <label className="grid gap-1" htmlFor={`${id}-source`}>{copy.source}
        <select id={`${id}-source`} className={field} value={sourceId} onChange={event => setSourceId(event.target.value)}>
          <option value="">{copy.noSource}</option>
          {sources.map(source => <option key={source.sourceId} value={source.sourceId}>{source.title} · {source.url}</option>)}
        </select>
      </label>
      <fieldset className="grid gap-1">
        <legend>{copy.locator}</legend>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <select aria-label={copy.locatorKind} className={field} value={locatorKind} onChange={event => setLocatorKind(event.target.value as "page" | "section")}>
            <option value="page">{copy.page}</option><option value="section">{copy.section}</option>
          </select>
          <input aria-label={copy.locator} className={field} type="number" min={1} step={1} inputMode="numeric" value={locator} onChange={event => setLocator(event.target.value)} />
        </div>
      </fieldset>
      <Button type="submit" disabled={pending} aria-disabled={pending}>{pending ? copy.sending : copy.submit}</Button>
      {status ? <p ref={statusRef} tabIndex={-1} role={status.kind === "error" ? "alert" : "status"} className="text-ink">{status.text}</p> : null}
    </form>
  </details>;
}
