import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getRenderSession, listRenderMembers } from "@/lib/request-reads";
import { toWorkspaceRole } from "@/lib/roles";
import { planCopy as copy } from "@/lib/copy/plan";
import { readPlanScreen, type PlanPreviewRow, type PlanScreenRow } from "@/lib/plans/screen";
import { readPlanChanges } from "@/lib/plans/review";
import { Badge } from "@/components/ui/badge";
import { StepDetail } from "@/components/realti/plan/step-detail";
import { AssistanceReference } from "@/components/realti/plan/assistance-reference";
import type { AssistanceReferenceView } from "@/lib/assistance-programs/types";
import { BuyerAgreementGuide } from "@/components/realti/plan/buyer-agreement-guide";
import type { BuyerAgreementView } from "@/lib/plans/buyer-agreement";
import { StepTime } from "@/components/realti/plan/step-history";
import { EvidenceDate } from "@/components/realti/rule-source";
import { PlanControls } from "./plan-controls";
import { SuggestCorrection, type CorrectionSourceOption } from "@/components/realti/plan/suggest-correction";
import { listCorrectionSources } from "@/lib/state-rules/corrections";
import { ReviewChanges } from "./review-changes";
import { planActionError } from "./action-error";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your Plan · realti" };
const linkClass = "inline-flex min-h-11 items-center text-sm font-semibold text-brand underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
function PreviewSteps({ rows, searchId, agreement, assistance, household, hasActiveAgent, correction }: { rows: PlanPreviewRow[]; searchId: string; agreement: BuyerAgreementView; assistance: AssistanceReferenceView; household: boolean; hasActiveAgent: boolean; correction: { homeId?: string; sources: CorrectionSourceOption[] } | null }) {
  return <ul className="grid gap-3">{rows.map((row, index) => <li key={index} className="min-w-0 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
    <details className="min-w-0">
      <summary className="min-h-11 cursor-pointer text-[17px] font-semibold focus-visible:outline-2 focus-visible:outline-brand">{row.title}</summary>
      <div className="mt-4"><StepDetail mode="preview" title={row.title} fullText={row.fullText} reason={row.reason} ownerLabel={row.ownerLabel ?? copy.notOnFile} source={row.source} date={row.date} requiredDocumentRole={row.requiredDocumentRole} backHref={`/s/${searchId}/plan`}
        guide={row.guide === "buyer_agreement" ? <BuyerAgreementGuide view={agreement} currentPin={row.source.pin} household={household} hasActiveAgent={hasActiveAgent} /> : row.reference === "assistance" ? <AssistanceReference view={assistance} /> : null} /></div>
      {correction && row.source.kind === "state_rule" && row.source.pin ? <div className="mt-4"><SuggestCorrection searchId={searchId} pin={row.source.pin} homeId={correction.homeId} sources={correction.sources} /></div> : null}
    </details>
  </li>)}</ul>;
}
function StoredSteps({ rows, searchId, section }: { rows: PlanScreenRow[]; searchId: string; section: string }) {
  return <ul className="grid gap-3">{rows.map(row => <li key={row.id} id={`step-${row.id}`} className="min-w-0 scroll-mt-20 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
      <h3 className="min-w-0 flex-1 font-display text-[19px] font-semibold leading-snug"><Link className="block min-h-11 break-words text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand" href={`/s/${searchId}/plan/steps/${row.id}?section=${section}`}>{row.title}</Link></h3>
      <Badge variant="neutral">{copy.statusLabels[row.status as keyof typeof copy.statusLabels] ?? row.status}</Badge>
    </div>
    <p className="mt-1 text-sm leading-relaxed text-muted">{row.reason}</p>
    <p className="mt-2 text-sm">{copy.ownerLabel}: {row.ownerLabel}</p>
    <p className="mt-2 text-sm text-muted">{copy.inputAsOf}: <EvidenceDate value={row.source.inputAsOf} zone={row.source.inputAsOfZone} />{row.source.inputAsOfZone ? ` · ${row.source.inputAsOfZone}` : null}</p>
    {row.date.kind !== "none" ? <p className="mt-2 text-sm">{copy.dateLabels[row.date.kind]}{row.date.on ? <> · <EvidenceDate value={row.date.on} /></> : null}{row.date.kind === "proposed" || row.date.kind === "unresolved" ? ` · ${copy.confirmDateInputs(row.source.askRole ?? "agent or attorney")}` : null}</p> : null}
    {row.date.missing.length ? <ul className="mt-2 grid gap-1 text-sm text-muted">{row.date.missing.map((question, i) => <li key={i}>{question}</li>)}</ul> : null}
    {row.date.attribution && (row.date.kind === "manual" || row.date.kind === "confirmed") ? <p className="mt-1 text-sm text-muted">{row.date.kind === "manual" ? copy.manualSetBy : copy.confirmedBy} {row.date.attribution.actor} · <StepTime at={row.date.attribution.at} /></p> : null}
    {row.dueState === "past_due" ? <p className="mt-1 text-sm text-muted">{copy.pastDue(row.source.askRole ?? "agent or attorney")}</p> : null}
    {row.date.kind === "legacy" ? <p className="mt-1 text-sm text-muted">{copy.ask(row.source.askRole ?? "agent or attorney")}</p> : null}
    {row.source.warnings.map((warning, i) => <p key={i} className="mt-2 text-sm">{warning}</p>)}
    {row.readOnlyReason ? <p className="mt-2 text-sm text-muted">{copy.readOnlyStep}</p> : null}
  </li>)}</ul>;
}
export default async function PlanPage({ params, searchParams }: { params: Promise<{ searchId: string }>; searchParams: Promise<{ homeId?: string | string[] }> }) {
  const { searchId } = await params, query = await searchParams;
  if (Array.isArray(query.homeId)) notFound();
  const session = await getRenderSession();
  if (!session) redirect("/login");
  const view = await readPlanScreen(session.user.id, searchId, query.homeId === "" ? null : query.homeId);
  if (!view.ok) notFound();
  const hasActiveAgent = view.household && (await listRenderMembers(searchId)).some(member => toWorkspaceRole(member.role) === "agent");
  const changes = view.mode === "stored" ? await readPlanChanges(session.user.id, searchId) : null;
  // Only an agent reads a non-household preview here (family has no Plan): RLT-40 correction intake.
  const correction = view.mode === "preview" && !view.household ? { homeId: query.homeId || undefined, sources: await listCorrectionSources() } : null;
  return <main className="mx-auto grid w-full min-w-0 max-w-4xl gap-6 px-4 py-6 text-ink sm:px-6 lg:py-8">
    <header className="grid gap-3">
      <h1 id="plan-heading" tabIndex={-1} className="font-display text-[34px] font-bold leading-tight tracking-tight">{copy.screenTitle}</h1>
      <p className="text-sm text-muted">{view.searchName}</p>
      <p className="text-sm font-semibold text-muted">{view.phase === "under_contract" ? copy.underContract : copy.beforeContract}</p>
      {view.context ? <p className="text-lg">{view.mode === "preview" ? copy.previewFor(view.context.address ?? copy.addressNotOnFile) : view.context.address ?? copy.addressNotOnFile}</p> : <p className="text-sm text-muted">{copy.chooseHome}</p>}
      <p className="max-w-prose text-sm leading-relaxed text-muted">{copy.aiNotice}</p>
      {view.household ? <Link className={linkClass} href={`/s/${searchId}/plan/intake${view.context ? `?homeId=${view.context.id}` : ""}`}>{copy.title}</Link> : null}
      {view.household ? <PlanControls searchId={searchId} view={{ context: view.context ? { id: view.context.id, addressKey: view.context.addressKey } : null, revision: view.revision, canBuild: view.canBuild, canRefresh: view.canRefresh, canUseHome: view.canUseHome }} /> : <p className="text-sm text-muted">{copy.previewReadOnly} · {copy.householdRefresh}</p>}
    </header>
    {view.mode === "preview" ? <>
      {view.preview.guidance ? <p className="text-sm text-muted">{view.preview.guidance}</p> : null}
      {view.preview.reviewGaps.map((gap, i) => <p key={i} className="text-sm">{gap}</p>)}
      <section aria-labelledby="preview-steps" className="grid gap-3"><h2 id="preview-steps" className="font-display text-[23px] font-bold">{copy.stepsTitle}</h2><PreviewSteps correction={correction} rows={view.preview.steps} searchId={searchId} agreement={view.buyerAgreement} assistance={view.assistanceReference} household={view.household} hasActiveAgent={hasActiveAgent} /></section>
      {view.preview.later.length ? <details className="grid gap-3"><summary className="min-h-11 cursor-pointer font-display text-[23px] font-bold">{copy.later}</summary><PreviewSteps correction={correction} rows={view.preview.later} searchId={searchId} agreement={view.buyerAgreement} assistance={view.assistanceReference} household={view.household} hasActiveAgent={hasActiveAgent} /></details> : null}
    </> : <>
      {view.guidance ? <p className="text-sm text-muted">{view.guidance}</p> : null}
      {view.reviewGaps.map((gap, i) => <p key={i} className="text-sm">{gap}</p>)}
      {changes?.ok ? <ReviewChanges searchId={searchId} view={changes} /> : null}
      {changes && !changes.ok ? <p role="alert" className="text-sm text-ink">{planActionError(changes.code)}</p> : null}
      {view.nextUp ? <section aria-labelledby="next-up" className="grid gap-2 rounded-card bg-brand-tint p-4 lg:p-[18px]"><h2 id="next-up" className="font-display text-[23px] font-bold">{copy.nextUp}</h2><Link className={linkClass} href={`#step-${view.nextUp.id}`}>{view.nextUp.title}</Link></section> : !view.groups.open.length && !view.groups.afterClosing.length ? <p className="text-sm text-muted">{copy.noUnfinished}</p> : null}
      <section id="steps" aria-labelledby="plan-steps" className="grid gap-3"><h2 id="plan-steps" className="font-display text-[23px] font-bold">{copy.stepsTitle}</h2><StoredSteps rows={view.groups.open} searchId={searchId} section="steps" /></section>
      {view.groups.afterClosing.length ? <section id="after-closing" aria-labelledby="after-closing-title" className="grid gap-3"><h2 id="after-closing-title" className="font-display text-[23px] font-bold">{copy.afterClosing}</h2><StoredSteps rows={view.groups.afterClosing} searchId={searchId} section="after-closing" /></section> : null}
      {view.groups.later.length ? <details><summary className="min-h-11 cursor-pointer font-display text-[23px] font-bold">{copy.later} ({view.counts.later})</summary><PreviewSteps correction={null} rows={view.groups.later} searchId={searchId} agreement={view.buyerAgreement} assistance={view.assistanceReference} household={view.household} hasActiveAgent={hasActiveAgent} /></details> : null}
      {([ ["completed", copy.completed], ["earlier", copy.earlierWork] ] as const).map(([key, title]) => <details key={key} id={key} className="min-w-0"><summary className="min-h-11 cursor-pointer font-display text-[23px] font-bold">{title} ({view.counts[key]})</summary><StoredSteps rows={view.groups[key]} searchId={searchId} section={key} /></details>)}
    </>}
  </main>;
}
