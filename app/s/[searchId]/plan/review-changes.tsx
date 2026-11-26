"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EvidenceDate, RuleSource } from "@/components/realti/rule-source";
import { StepTime } from "@/components/realti/plan/step-history";
import { planCopy as copy } from "@/lib/copy/plan";
import { workspaceRoleLabels, type WorkspaceRole } from "@/lib/roles";
import type { PlanChange, PlanChangesView, PlanProposal } from "@/lib/plans/review";
import type { CountingConvention } from "@/lib/state-rules/periods";
import { reviewPlanChangeAction, adoptPlanProposalAction, keepPlanProposalAction } from "./review-actions";
import { DateConfirmation } from "./step-actions";

type Field = "title" | "reason" | "domain" | "ownerRole" | "assignedUserId";
type Choice = "keep" | "replace" | "earlier" | "keep_date" | "adopt" | "keep_earlier";
type Item = PlanChange | PlanProposal;
const fields: Field[] = ["title", "reason", "domain", "ownerRole", "assignedUserId"];
const domains: Record<string, string> = { general: "General", financing: "Financing", title: "Title", inspection: "Inspection", insurance: "Insurance" };
function fieldValue(value: PlanChange["old"], field: Field) {
  if (field === "assignedUserId") return value.assignedUserId ? copy.assigned : copy.unassigned;
  if (field === "ownerRole") return workspaceRoleLabels[value.ownerRole as WorkspaceRole] ?? copy.notOnFile;
  if (field === "domain") return domains[value.domain] ?? copy.notOnFile;
  return value[field];
}
function Convention({ value }: { value: CountingConvention }) {
  const period = value.period;
  const anchorKeys = "anchorChoice" in period && period.anchorChoice ? period.anchorChoice.events : [period.anchor];
  const days = "offset" in period ? typeof period.offset.days === "number" ? period.offset.days : value.inputs[period.offset.days.fact]?.value : null;
  return <dl className="grid min-w-0 gap-2 text-sm">
    {anchorKeys.map((key, index) => {
      const fact = value.inputs[key];
      const event = fact?.value;
      return <div key={key} className="min-w-0"><dt className="text-muted">Anchor{anchorKeys.length > 1 ? ` ${index + 1}` : ""}</dt><dd>
        {event && typeof event === "object" && "on" in event && typeof event.on === "string" ? <EvidenceDate value={event.on} /> : copy.notOnFile}
        {fact ? <> · {copy.inputAsOf}: <EvidenceDate value={fact.asOf} /></> : null}
      </dd></div>;
    })}
    {"anchorChoice" in period && period.anchorChoice ? <div><dt className="text-muted">Anchor selection</dt><dd>{period.anchorChoice.operator === "earliest" ? "Earliest" : "Latest"}</dd></div> : null}
    {"offset" in period ? <>
      <div><dt className="text-muted">Days</dt><dd>{typeof days === "number" ? days : copy.notOnFile} · {period.count === "business" ? "Business days" : "Calendar days"} · {period.offset.direction === "before" ? "Before anchor" : "After anchor"}</dd></div>
      <div><dt className="text-muted">Include anchor</dt><dd>{period.includeAnchor ? "Yes" : "No"}</dd></div>
    </> : <div><dt className="text-muted">Annual date</dt><dd>{period.annual.month}/{period.annual.day} · First occurrence on or after the anchor</dd></div>}
    {period.calendarId ? <div className="break-words"><dt className="text-muted">Calendar</dt><dd>{period.calendarId} · {period.calendarVersion}</dd></div> : null}
    <div><dt className="text-muted">Roll</dt><dd>{period.roll === "next_business" ? "Next business day" : period.roll === "previous_business" ? "Previous business day" : "None"}</dd></div>
    {value.absoluteDate ? <div><dt className="text-muted">Absolute date</dt><dd><EvidenceDate value={value.absoluteDate.on} /> · {copy.inputAsOf}: <EvidenceDate value={value.absoluteDate.asOf} /></dd></div> : null}
  </dl>;
}
function ComparisonDate({ value }: { value: PlanChange["old"]["date"] }) {
  const zone = value.zone ?? value.derivation?.propertyZone ?? null;
  const cutoff = value.cutoff ?? value.derivation?.period.cutoff ?? null;
  const computedUtc = value.computedUtc ?? value.derivation?.computedUtc ?? null;
  return <section className="grid min-w-0 gap-2">
    <h4 className="font-semibold">{copy.dateTitle}</h4>
    <p className="text-sm">{copy.dateLabels[value.kind]}</p>
    {value.on ? <><p><EvidenceDate value={value.on} /></p><p className="text-sm text-muted">{cutoff ? `${cutoff} · ${zone ?? copy.notOnFile}` : copy.noCutoff}</p></> : null}
    {zone && !cutoff ? <p className="text-sm text-muted">{zone}</p> : null}
    {computedUtc ? <p className="text-sm">{copy.calculatedInstant}: <StepTime at={computedUtc} /></p> : null}
    {value.by && value.at && (value.kind === "manual" || value.kind === "confirmed") ? <p className="text-sm">{value.kind === "manual" ? copy.manualSetBy : copy.confirmedBy} {value.by} · <StepTime at={value.at} /></p> : null}
    {value.derivation ? <Convention value={value.derivation} /> : null}
  </section>;
}
function ComparisonSource({ value }: { value: PlanChange["old"]["source"] }) {
  return <RuleSource value={{ kind: value.kind === "document" ? "document" : value.kind === "state_rule" ? "state_rule" : "manual",
    pin: value.ruleId && value.ruleVersion ? { ruleId: value.ruleId, ruleVersion: value.ruleVersion } : null,
    originalStatus: null, status: null, checkStatus: null, effectiveOn: null, verifiedAt: null, inputAsOf: null, inputAsOfZone: null,
    available: value.available, url: value.url, quote: value.quote, locator: value.locator, askRole: null, warnings: value.notice ? [value.notice] : [],
  }} />;
}
function Comparison({ item }: { item: Item }) {
  return <div className="grid min-w-0 gap-4">
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{item.old.title}</caption>
        <thead><tr className="border-b border-line"><td className="w-1/5" /><th scope="col" className="p-2 text-left">{copy.existingStep}</th><th scope="col" className="p-2 text-left">{copy.proposedStep}</th></tr></thead>
        <tbody>{fields.map(field => <tr key={field} className="border-b border-line align-top"><th scope="row" className="break-words p-2 text-left font-medium text-muted">{copy.fieldLabels[field]}</th>
          <td className="whitespace-pre-wrap break-words p-2 [overflow-wrap:anywhere]">{fieldValue(item.old, field)}</td>
          <td className="whitespace-pre-wrap break-words p-2 [overflow-wrap:anywhere]">{item.proposed ? fieldValue(item.proposed, field) : copy.notOnFile}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <section className="grid min-w-0 content-start gap-4"><h3 className="font-semibold">{copy.existingStep}</h3><ComparisonDate value={item.old.date} /><ComparisonSource value={item.old.source} /></section>
      <section className="grid min-w-0 content-start gap-4"><h3 className="font-semibold">{copy.proposedStep}</h3>{item.proposed ? <><ComparisonDate value={item.proposed.date} /><ComparisonSource value={item.proposed.source} /></> : <p>{copy.notOnFile}</p>}</section>
    </div>
  </div>;
}
function ReviewItem({ searchId, item, onSaved, focusReview }: { searchId: string; item: Item; onSaved: () => void; focusReview: () => void }) {
  const router = useRouter();
  const id = useId();
  const [adoptFields, setAdoptFields] = useState<Field[]>([]);
  const [dropManualDate, setDropManualDate] = useState(false);
  const [confirming, setConfirming] = useState<"replace" | "adopt" | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const succeeded = useRef(false);
  const request = useRef<{ key: string; mutationId: string } | null>(null);
  const proposal = "comparisonOnly" in item;
  const canReplace = item.choices.some(choice => choice === "replace" || choice === "adopt") && item.proposed !== null;
  const choiceLabels: Record<Choice, string> = { keep: item.choices.some(choice => choice === "earlier") ? copy.keepFollowUp : copy.keepStep, replace: copy.replaceStep, earlier: copy.earlier, keep_date: copy.keepDate, adopt: copy.adoptProposal, keep_earlier: copy.keepEarlier };
  useEffect(() => { if (error && !pending) alert.current?.focus(); }, [error, pending, confirming]);
  function submit(choice: Choice) {
    if (pending || saved) return;
    const key = `${choice}:${adoptFields.join(",")}:${dropManualDate}`;
    if (!request.current || request.current.key !== key) request.current = { key, mutationId: crypto.randomUUID() };
    const identity = { mutationId: request.current.mutationId, expectedReviewHash: item.expectedReviewHash };
    const selections = { adoptFields, dropManualDate };
    setError("");
    start(async () => {
      try {
        const result = proposal
          ? choice === "adopt" ? await adoptPlanProposalAction(searchId, { ...identity, contextKey: item.contextKey, semanticKey: item.semanticKey, ...selections })
            : await keepPlanProposalAction(searchId, { ...identity, contextKey: item.contextKey, semanticKey: item.semanticKey })
          : await reviewPlanChangeAction(searchId, item.stepId, { ...identity, choice: choice as "keep" | "replace" | "earlier" | "keep_date", ...(choice === "replace" ? selections : {}) });
        if (!result.ok) { setError(result.code === "stale_review" || result.code === "stale_step" || result.code === "step_read_only" ? copy.reviewStale : result.code === "validation" ? copy.invalid : copy.actionFailed); return; }
        succeeded.current = true;
        setConfirming(null); setSaved(true); request.current = null;
        onSaved(); router.refresh();
      } catch { setError(copy.actionFailed); }
    });
  }
  return <article className="grid min-w-0 gap-4 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
    <h3 className="font-display text-[19px] font-bold tracking-[-0.02em]">{item.old.title}</h3>
    {item.causes.length ? <ul className="grid gap-1 text-sm text-muted">{item.causes.map(cause => <li key={cause}>{copy.reviewCauseLabels[cause as keyof typeof copy.reviewCauseLabels] ?? copy.changesTitle}</li>)}</ul> : null}
    <Comparison item={item} />
    {item.notices.length ? <ul className="grid gap-2 text-sm">{item.notices.map((notice, index) => <li key={index}>{notice}</li>)}</ul> : null}
    {canReplace ? <fieldset disabled={pending || saved} className="grid min-w-0 gap-2">
      <legend className="mb-2 text-sm text-muted">{copy.carryEdits}</legend>
      {fields.filter(field => item.preservedFields.includes(field)).map(field => <label key={field} className="flex min-h-11 min-w-0 items-center gap-3 text-sm">
        <input type="checkbox" className="size-4 shrink-0 accent-brand" checked={adoptFields.includes(field)} onChange={event => { setAdoptFields(previous => event.target.checked ? [...previous, field] : previous.filter(value => value !== field)); request.current = null; setError(""); }} />
        {copy.useProposedField(copy.fieldLabels[field])}
      </label>)}
      {item.old.date.kind === "manual" ? <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-4 shrink-0 accent-brand" checked={dropManualDate} onChange={event => { setDropManualDate(event.target.checked); request.current = null; setError(""); }} />{copy.dropManualDate}</label> : null}
    </fieldset> : null}
    <div className="flex flex-wrap gap-2">{item.choices.map(choice => choice === "confirm_date"
      ? <DateConfirmation key={choice} searchId={searchId} stepId={item.stepId} label={copy.confirmNewDate} onSaved={onSaved} />
      : <Button key={choice} type="button" variant={choice === "replace" || choice === "adopt" ? "primary" : "secondary"} pending={pending} disabled={saved || ((choice === "replace" || choice === "adopt") && !canReplace)} onClick={event => {
        setError(""); if (choice === "replace" || choice === "adopt") { trigger.current = event.currentTarget; setConfirming(choice); } else submit(choice);
      }}>{choiceLabels[choice]}</Button>)}</div>
    {!confirming && error ? <p ref={alert} tabIndex={-1} role="alert" className="text-sm text-no-text">{error}</p> : null}
    <Dialog open={confirming !== null} onOpenChange={open => { if (!pending && !open) { setConfirming(null); setError(""); } }}>
      <DialogContent aria-describedby={`${id}-description`} onCloseAutoFocus={event => { event.preventDefault(); if (succeeded.current) focusReview(); else trigger.current?.focus(); }}>
        <DialogHeader><DialogTitle>{confirming === "adopt" ? copy.adoptProposal : copy.replaceStep}</DialogTitle><DialogDescription id={`${id}-description`}>{item.old.title}</DialogDescription></DialogHeader>
        <p className="text-sm">{copy.carryEdits}</p>
        {error ? <p ref={alert} tabIndex={-1} role="alert" className="text-sm text-no-text">{error}</p> : null}
        <DialogFooter><Button variant="secondary" pending={pending} onClick={() => { setConfirming(null); setError(""); }}>{copy.cancel}</Button><Button pending={pending} onClick={() => { if (confirming) submit(confirming); }}>{confirming === "adopt" ? copy.adoptProposal : copy.replaceStep}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </article>;
}
export function ReviewChanges({ searchId, view }: { searchId: string; view: PlanChangesView }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [savedCount, setSavedCount] = useState(0);
  function focusReview() { heading.current?.focus(); }
  function onSaved() { setSavedCount(count => count + 1); focusReview(); }
  return <section aria-label={copy.changesTitle} className="grid min-w-0 gap-4">
    <h2 ref={heading} id="plan-change-review" tabIndex={-1} className="font-display text-[23px] font-bold tracking-[-0.02em] text-ink">{copy.changesTitle}</h2>
    <p role="status" aria-live="polite" className="text-sm">{savedCount ? <span key={savedCount}>{copy.planSaved}</span> : null}</p>
    {view.warnings.length ? <ul className="grid gap-2 text-sm">{view.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul> : null}
    {view.gaps.length ? <ul className="grid gap-2 text-sm">{view.gaps.map((gap, index) => <li key={index}>{gap.text}</li>)}</ul> : null}
    {view.changes.map(item => <ReviewItem key={`${item.stepId}:${item.expectedReviewHash}`} searchId={searchId} item={item} onSaved={onSaved} focusReview={focusReview} />)}
    {view.proposals.map(item => <ReviewItem key={`${item.contextKey}:${item.semanticKey}:${item.expectedReviewHash}`} searchId={searchId} item={item} onSaved={onSaved} focusReview={focusReview} />)}
    {!view.changes.length && !view.proposals.length ? <p className="text-sm text-muted">{copy.noChanges}</p> : null}
  </section>;
}
