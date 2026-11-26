import { Badge } from "@/components/ui/badge";
import { planCopy as copy } from "@/lib/copy/plan";
import { cashToCloseCopy as referenceCopy } from "@/lib/copy/cash-to-close";

export type ReferenceSourceView = {
  kind: "reference";
  url: string | null;
  publisher: string | null;
  locator: string | null;
  sourcePeriod: string | null;
  effectiveOn: string | null;
  checkedAt: string | null;
  warnings: string[];
  available: boolean;
  askRole: string | null;
};

export type RuleSourceView = {
  kind: "manual" | "state_rule" | "document";
  pin: { ruleId: string; ruleVersion: string } | null;
  originalStatus: "AI-drafted" | "Confirmed" | null;
  status: "AI-drafted" | "Confirmed" | "needs-re-check" | "retired" | null;
  authorityKind?: "law" | "regulation" | "public_form" | "custom" | "explanation" | null;
  checkStatus: "pass" | "mismatch" | "insufficient_evidence" | null;
  effectiveOn: string | null;
  verifiedAt: string | null;
  inputAsOf: string | null;
  inputAsOfZone: string | null;
  templateVerifiedOn?: string | null;
  available: boolean;
  url: string | null;
  quote: string | null;
  locator: string | null;
  warnings: string[];
  askRole: string | null;
};

// Date-only evidence stays on its civil date. Instants use the explicitly
// supplied zone; source verification defaults to UTC, matching other evidence.
export function EvidenceDate({ value, zone = "UTC" }: { value: string | null; zone?: string | null }) {
  if (!value) return <>{copy.notOnFile}</>;
  const date = new Date(value), dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!Number.isFinite(date.getTime()) || (dateOnly && date.toISOString().slice(0, 10) !== value)) return <>{copy.notOnFile}</>;
  let label: string | null;
  try {
    label = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: dateOnly ? "UTC" : zone ?? "UTC" }).format(date);
  } catch { label = null; }
  return label === null ? <>{copy.notOnFile}</> : <time dateTime={value}>{label}</time>;
}
function publicHref(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? value : null;
  } catch { return null; }
}
export function RuleSource({ value, showGuidance = true }: { value: RuleSourceView | ReferenceSourceView; showGuidance?: boolean }) {
  if (value.kind === "reference") return <ReferenceSource value={value} showGuidance={showGuidance} />;
  const href = value.available ? publicHref(value.url) : null;
  const rule = value.kind === "state_rule";
  const status = value.status === "needs-re-check" ? "Needs re-check" : value.status === "retired" ? "Retired" : value.status;
  return <section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
    <h2 className="font-display text-[19px] font-bold tracking-[-0.02em] text-ink">{copy.sourceTitle}</h2>
    {rule ? <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <p className="min-w-0 break-words [overflow-wrap:anywhere]">{copy.rulePin}: {value.pin ? `${value.pin.ruleId} · ${value.pin.ruleVersion}` : copy.ruleNotOnFile}</p>
      <Badge variant="neutral">{value.originalStatus ?? copy.notOnFile}</Badge>
    </div> : null}
    {value.warnings.length ? <ul className="grid gap-2 text-sm text-ink">{value.warnings.map((warning, index) => <li key={index} className="break-words [overflow-wrap:anywhere]">{warning}</li>)}</ul> : null}
    <dl className="grid min-w-0 text-sm">
      {rule ? <>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.authorityTitle}</dt><dd className="min-w-0 break-words text-right">{value.authorityKind ? copy.authorityLabels[value.authorityKind] : copy.notOnFile}</dd></div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.ruleStatus}</dt><dd className="min-w-0 break-words text-right">{status ?? copy.notOnFile}</dd></div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.ruleCheck}</dt><dd className="min-w-0 break-words text-right">{value.checkStatus === null ? copy.notOnFile : copy.checkLabels[value.checkStatus]}</dd></div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.effectiveDate}</dt><dd className="min-w-0 break-words text-right"><EvidenceDate value={value.effectiveOn} /></dd></div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.lastVerified}</dt><dd className="min-w-0 break-words text-right"><EvidenceDate value={value.verifiedAt} /></dd></div>
      </> : null}
      {value.templateVerifiedOn ? <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.templateVerified}</dt><dd className="min-w-0 break-words text-right"><EvidenceDate value={value.templateVerifiedOn} /></dd></div> : null}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{copy.inputAsOf}</dt><dd className="min-w-0 break-words text-right"><EvidenceDate value={value.inputAsOf} zone={value.inputAsOfZone} />{value.inputAsOf && value.inputAsOfZone ? ` · ${value.inputAsOfZone}` : null}</dd></div>
    </dl>
    {value.available ? <div className="grid min-w-0 gap-2 text-sm">
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 min-w-0 items-center break-words text-brand underline decoration-brand/40 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-brand focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"><span className="min-w-0 break-words [overflow-wrap:anywhere]">{href}</span></a> : <p>{copy.sourceNotOnFile}</p>}
      {value.quote ? <blockquote className="min-w-0 whitespace-pre-wrap break-words border-l-2 border-line pl-3 [overflow-wrap:anywhere]">{value.quote}</blockquote> : null}
      {value.locator ? <p className="break-words text-muted [overflow-wrap:anywhere]">{value.locator}</p> : null}
    </div> : <p className="text-sm text-muted">{value.kind === "document" ? copy.sourceUnavailable : copy.sourceNotOnFile}</p>}
    {showGuidance ? <>
      <p className="text-sm text-muted">{copy.ask(value.askRole ?? "agent or attorney")}</p>
      <p className="text-sm leading-relaxed text-muted">{copy.aiNotice}</p>
    </> : null}
  </section>;
}

function ReferenceSource({ value, showGuidance }: { value: ReferenceSourceView; showGuidance: boolean }) {
  const href = value.available ? publicHref(value.url) : null;
  return <section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
    <h2 className="font-display text-[19px] font-bold tracking-[-0.02em] text-ink">{copy.sourceTitle}</h2>
    {value.warnings.length ? <ul className="grid gap-2 text-sm">{value.warnings.map((warning, index) => <li key={index} className="break-words [overflow-wrap:anywhere]">{warning}</li>)}</ul> : null}
    <dl className="grid min-w-0 text-sm">
      {[
        [referenceCopy.publisher, value.publisher ?? copy.notOnFile],
        [referenceCopy.sourcePeriod, value.sourcePeriod ?? copy.notOnFile],
        [copy.effectiveDate, <EvidenceDate key="effective" value={value.effectiveOn} />],
        [referenceCopy.referenceChecked, <EvidenceDate key="checked" value={value.checkedAt} />],
      ].map(([label, content], index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-right">{content}</dd></div>)}
    </dl>
    {value.available ? <div className="grid min-w-0 gap-2 text-sm">
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 min-w-0 items-center text-brand underline underline-offset-4 focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"><span className="min-w-0 break-words [overflow-wrap:anywhere]">{href}</span></a> : <p>{copy.sourceNotOnFile}</p>}
      {value.locator ? <p className="break-words text-muted [overflow-wrap:anywhere]">{value.locator}</p> : null}
    </div> : <p className="text-sm text-muted">{copy.sourceNotOnFile}</p>}
    {showGuidance ? <>
      <p className="text-sm text-muted">{copy.ask(value.askRole ?? "lender")}</p>
      <p className="text-sm leading-relaxed text-muted">{copy.aiNotice}</p>
    </> : null}
  </section>;
}
