import Link from "next/link";
import type { ReactNode } from "react";
import { planCopy as copy } from "@/lib/copy/plan";
import type { CompletionView } from "@/lib/plans/completion";
import { EvidenceDate, RuleSource, type RuleSourceView } from "../rule-source";
import { StepCompletion } from "./step-completion";
import { StepTime } from "./step-history";

export type StepDateView = {
  kind: "none" | "unresolved" | "proposed" | "confirmed" | "manual" | "legacy";
  on: string | null;
  zone: string | null;
  cutoff: string | null;
  computedUtc: string | null;
  attribution: { actor: string; at: string } | null;
  missing: string[];
  derivation: { label: string; value: string | null }[];
};
type DetailFields = {
  title: string;
  reason: string;
  fullText?: string | null;
  ownerLabel: string;
  backHref: string;
  source: RuleSourceView;
  date: StepDateView;
  documents?: { title: string | null; available: boolean; metadataOnly?: boolean }[];
  requiredDocumentRole?: string | null;
  guide?: ReactNode;
};
export type StepDetailProps = DetailFields & (
  | { mode: "stored"; searchId: string; completion: CompletionView; actions?: ReactNode }
  | { mode: "preview"; searchId?: never; completion?: never; actions?: never }
);
function CutoffInstant({ at, zone }: { at: string; zone: string | null }) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return <>{copy.notOnFile}</>;
  let label: string | null;
  try {
    label = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: zone ?? "UTC", timeZoneName: "shortOffset" }).format(date);
  } catch { label = null; }
  return label === null ? <>{copy.notOnFile}</> : <time dateTime={at}>{label}</time>;
}
export function StepDetail(props: StepDetailProps) {
  const { date } = props;
  const attributed = props.mode === "stored" && (date.kind === "confirmed" || date.kind === "manual") ? date.attribution : null;
  const ask = copy.ask(props.source.askRole ?? "agent or attorney");
  const Heading = props.mode === "stored" ? "h1" : "h3";
  return <article className="grid min-w-0 gap-5 break-words text-ink [overflow-wrap:anywhere]">
    <Link href={props.backHref} className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-brand underline underline-offset-4 focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{copy.backToPlan}</Link>
    <header className="grid min-w-0 gap-2">
      <Heading id={props.mode === "stored" ? "plan-step-heading" : undefined} tabIndex={props.mode === "stored" ? -1 : undefined} className="font-display text-[26px] font-semibold leading-tight">{props.title}</Heading>
      <p className="text-sm text-muted">{copy.ownerLabel}: {props.ownerLabel}</p>
      <p className="whitespace-pre-wrap leading-relaxed">{props.reason}</p>
      {props.fullText && props.fullText !== props.title && props.fullText !== props.reason ? <p className="whitespace-pre-wrap leading-relaxed">{props.fullText}</p> : null}
      {props.mode === "preview" ? <p className="text-sm text-muted">{copy.previewReadOnly}</p> : null}
    </header>
    {props.guide}
    <RuleSource value={props.source} />
    <section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <h2 className="font-display text-[19px] font-bold tracking-[-0.02em]">{copy.dateTitle}</h2>
      <p className="text-sm font-semibold">{date.kind === "legacy" ? `${copy.dateLabels.legacy} · ${ask}` : copy.dateLabels[date.kind]}{date.kind === "proposed" || date.kind === "unresolved" ? ` · ${copy.confirmDateInputs(props.source.askRole ?? "agent or attorney")}` : null}</p>
      {date.on ? <p><EvidenceDate value={date.on} /></p> : null}
      {date.on ? <p className="text-sm text-muted">{date.cutoff ? `${date.cutoff} · ${date.zone ?? copy.notOnFile}` : `${copy.noCutoff} · ${ask}`}</p> : null}
      {date.on && date.cutoff && date.computedUtc ? <p className="text-sm"><CutoffInstant at={date.computedUtc} zone={date.zone} /></p> : null}
      {date.on && date.zone && !date.cutoff ? <p className="text-sm text-muted">{date.zone}</p> : null}
      {attributed ? <p className="text-sm">{date.kind === "manual" ? copy.manualSetBy : copy.confirmedBy} {attributed.actor} · <StepTime at={attributed.at} /></p> : null}
      {date.missing.length ? <ul className="grid gap-2 text-sm">{date.missing.map((missing, index) => <li key={index}>{missing}</li>)}</ul> : null}
      {date.derivation.length ? <dl className="grid min-w-0 text-sm">{date.derivation.map((row, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line py-2"><dt className="text-muted">{row.label}</dt><dd className="min-w-0 break-words text-right">{row.value ?? copy.notOnFile}</dd></div>)}</dl> : null}
    </section>
    {props.documents || props.requiredDocumentRole ? <section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <h2 className="font-display text-[19px] font-bold tracking-[-0.02em]">{copy.documentsTitle}</h2>
      {props.documents?.length ? <ul className="grid gap-2 text-sm">{props.documents.map((doc, index) => <li key={index}>{doc.available ? doc.title ?? copy.documentNotOnFile : copy.documentNotOnFile}{doc.available && doc.metadataOnly ? <p className="text-muted">{copy.fileNotOnFile}</p> : null}</li>)}</ul> : <p className="text-sm text-muted">{copy.documentNotOnFile}</p>}
      {props.requiredDocumentRole ? <p className="text-sm text-muted">{copy.missingDocument(props.requiredDocumentRole)}</p> : null}
    </section> : null}
    {props.mode === "stored" ? <>
      {props.actions}
      <section className="min-w-0 rounded-card border border-line bg-surface p-4 lg:p-[18px]"><StepCompletion searchId={props.searchId} view={props.completion} /></section>
    </> : null}
  </article>;
}
