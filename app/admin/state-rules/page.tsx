import Link from "next/link";
import { cashToCloseCopy as referenceCopy } from "@/lib/copy/cash-to-close";
import { SiteHeader } from "@/components/realti/site-header";
import { rulesCopy as c,rulesError,reviewCopy } from "@/lib/copy/state-rules";
import { requireRulesAdmin,rulesOverview } from "@/lib/state-rules/admin";
import { rulesReviewOverview, rulesReviewItem, rulesReviewRule, rulesReviewSource } from "@/lib/state-rules/review-admin";
import { RuleReviewPanel } from "./review-panel";
import { reviewHref } from "@/lib/state-rules/review-links";
import type { RuleReviewQuery } from "@/lib/state-rules/review-types";
import { rulePdfMaxPages } from "@/lib/limits";
import { IngestSourceForm,RegisterSourceForm,SettleReservationForm } from "./source-forms";
import { sourceCheckWindow } from "@/lib/state-rules/freshness";

export const maxDuration=180;
export const dynamic="force-dynamic";
const date=(value:Date|null) => value ? new Date(value).toISOString().replace("T"," ").replace(/\.\d{3}Z$/," UTC"):c.notOnFile;
const permitted=(source:{rights?:string})=>source.rights==="public_government"||source.rights==="permitted_public";
const card="rounded-card border border-line bg-surface p-[18px]";
export default async function RulesAdminPage({searchParams}: {searchParams?:Promise<Record<string,string|string[]|undefined>>} = {}) {
  const session=await requireRulesAdmin();
  const params=await searchParams ?? {};
  const value=(key:string)=>typeof params[key]==="string"?params[key] as string:undefined;
  const status=value("status");
  const itemId=value("item"),ruleId=value("ruleId"),sourceId=value("sourceId"),hash=value("hash");
  const query:RuleReviewQuery={state:value("state"),cause:value("cause"),status:status==="pending"||status==="resolved"||status==="dismissed"?status:undefined,page:Number(value("page")),historyPage:Number(value("historyPage")),rulePage:Number(value("rulePage"))};
  const view=await rulesOverview({sourcePage:Number(value("sourcePage")),sourceId:!itemId&&!ruleId?sourceId:undefined});
  const review=await rulesReviewOverview(query);
  // One explicit selection can load evidence. The default GET stays metadata-only.
  const detail=itemId?await rulesReviewItem(itemId):null;
  const selectedRule=!itemId&&ruleId?await rulesReviewRule({ruleId,version:Number(value("version"))}):null;
  const selectedEvidence=!itemId&&!ruleId&&sourceId&&hash?await rulesReviewSource({sourceId,snapshotHash:hash}):null;
  const now=new Date();
  const sources=view.sources.map(source=>({...source,checkWindow:sourceCheckWindow(source,now)}));
  const selectedSource=view.selectedSource?{...view.selectedSource,checkWindow:sourceCheckWindow(view.selectedSource,now)}:null;
  const filters={state:query.state,cause:query.cause,status:query.status};
  return <div className="min-h-dvh">
    <SiteHeader user={{id:session.user.id,name:session.user.name,email:session.user.email}}/>
    <main className="mx-auto w-full max-w-[1280px] px-4 pb-10 lg:px-8 lg:pt-4 lg:pb-16">
      <Link href="/" className="inline-flex min-h-11 items-center font-semibold text-brand">{c.back}</Link>
      <h1 className="font-display text-[34px] leading-tight font-bold tracking-[-0.035em] text-ink lg:text-[40px]">{c.title}</h1>
      <p className="mt-2 text-muted">{c.intro}</p>
      {itemId&&!detail?<p className="mt-4 text-sm">{reviewCopy.pendingUnavailable}</p>:null}
      <RuleReviewPanel view={review} filters={filters} detail={detail} selectedRule={selectedRule} selectedSource={selectedEvidence} showDraft={value("draft")==="1"}/>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="budget-heading" className={card}>
            <h2 id="budget-heading" className="font-display text-xl font-bold">{c.budget}</h2>
            <p className="mt-2 text-sm">{view.enabled?c.enabled:c.disabled}</p>
            {view.providerUnavailable?<p role="status" className="mt-2 text-sm text-no-text">{c.providerUnavailable}{view.providerUnavailableAt?<> {c.asOf} <time dateTime={view.providerUnavailableAt.toISOString()}>{date(view.providerUnavailableAt)}</time></>:null}</p>:null}
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><dt>{c.period}</dt><dd>{view.period}</dd><dt>{c.usage}</dt><dd>{view.usage}</dd><dt>{c.cap}</dt><dd>{view.cap}</dd><dt>{c.demand}</dt><dd>{view.sourceDemand}</dd></dl>
          </section>
          <section aria-labelledby="register-heading" className={card}>
            <h2 id="register-heading" className="mb-4 font-display text-xl font-bold">{c.register}</h2>
            <RegisterSourceForm existingDemand={view.sourceDemand}/>
          </section>
          {!selectedSource&&view.jobs.some(job=>job.jobType==="ingest")?<section aria-labelledby="unsettled-ingestion-heading" className={card}>
            <h2 id="unsettled-ingestion-heading" className="font-display text-xl font-bold">{c.unsettledReservations}</h2>
            <ul className="mt-3 divide-y divide-line text-sm">{view.jobs.filter(job=>job.jobType==="ingest").map(job=><li key={job.id} className="min-w-0 py-3">
              <h3 className="break-words font-semibold">{job.sourceId??c.notOnFile}</h3><p className="break-all font-mono text-xs">{job.id}</p>
              <p>{c.states[job.state]??c.notOnFile} · {date(job.createdAt)}</p>
              <p>{c.reservedCredits}: {view.reservations.find(reservation=>reservation.jobId===job.id)?.reservedCredits??c.notOnFile}</p>
              {job.errorCode?<p>{rulesError(job.errorCode)}</p>:null}
              {job.sourceId?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({sourceId:job.sourceId})}>{c.viewSource}</a>:null}
            </li>)}</ul>
          </section>:null}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="sources-heading"><h2 id="sources-heading" className="mb-3 font-display text-xl font-bold">{c.registered}</h2>
            {selectedSource?<section aria-labelledby="selected-source-heading" className={`${card} mb-4`}>
              <h3 id="selected-source-heading" className="font-semibold break-words">{selectedSource.sourceId}</h3><a className="mt-1 block text-sm break-all text-brand underline" href={selectedSource.canonicalUrl} rel="noreferrer" target="_blank">{selectedSource.canonicalUrl}</a>
              <p className="mt-2 break-words text-sm">{selectedSource.publisher}</p><p className="mt-1 break-words text-sm text-muted [overflow-wrap:anywhere]">{selectedSource.permissionNotes}</p>
              {selectedSource.hasUnsettledReservation?<p className="mt-2 text-sm font-semibold">{c.unsettledReservation}</p>:null}
              {permitted(selectedSource)&&selectedSource.needsAttention?<p className="mt-2 text-sm text-no-text">{rulesError("source_needs_attention")}</p>:null}
              {permitted(selectedSource)&&selectedSource.referenceHealth?.disabled?<p className="mt-2 text-sm">{referenceCopy.automationDisabled}</p>:null}
              {selectedSource.referenceHealth?.needsReview?<p className="mt-2 text-sm font-semibold">{referenceCopy.needsReview}</p>:null}
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt>{c.health}</dt><dd>{!permitted(selectedSource)?referenceCopy.automationDisabled:selectedSource.checkWindow.overdue?c.overdue:(c.states[selectedSource.health] ?? c.notOnFile)}</dd>
                <dt>{c.attempted}</dt><dd className="break-words">{date(selectedSource.lastAttemptAt)}</dd><dt>{c.retrieved}</dt><dd>{date(selectedSource.lastSuccessAt)}</dd>{permitted(selectedSource)?<><dt>{c.due}</dt><dd>{date(selectedSource.checkWindow.deadline)}</dd></>:null}
                <dt>{c.projected}</dt><dd>{permitted(selectedSource)?(selectedSource.maxPdfPages ?? rulePdfMaxPages)+1:0} {c.credits}</dd>
              </dl><p className="mt-3 text-xs text-muted">{c.ingestHelp}</p>
              <IngestSourceForm key={`${selectedSource.sourceId}:${selectedSource.lastAttemptAt?.toISOString()}`} sourceId={selectedSource.sourceId} lastAttemptAt={selectedSource.lastAttemptAt?.toISOString() ?? null} requestId={crypto.randomUUID()} enabled={view.enabled&&permitted(selectedSource)}/>
            </section>:null}
            {!sources.length?<p className={card}>{c.empty}</p>:<ul className="flex flex-col gap-3">{sources.filter(source=>source.sourceId!==selectedSource?.sourceId).map((source) => <li key={source.id} className={card}>
              <h3 className="font-semibold break-words">{source.sourceId}</h3><p className="mt-2 text-sm">{!permitted(source)?referenceCopy.automationDisabled:source.checkWindow.overdue?c.overdue:(c.states[source.health]??c.notOnFile)}</p>{permitted(source)?<p className="text-sm">{c.due}: {date(source.checkWindow.deadline)}</p>:null}
              {permitted(source)&&source.referenceHealth?.disabled?<p className="mt-2 text-sm">{referenceCopy.automationDisabled}</p>:null}
              {source.referenceHealth?.needsReview?<p className="mt-2 text-sm font-semibold">{referenceCopy.needsReview}</p>:null}
              {source.hasUnsettledReservation?<p className="mt-2 text-sm font-semibold">{c.unsettledReservation}</p>:null}
              {permitted(source)&&source.needsAttention?<p className="mt-2 text-sm text-no-text">{rulesError("source_needs_attention")}</p>:null}
              <a className="inline-flex min-h-11 items-center text-sm text-brand underline" href={reviewHref({sourceId:source.sourceId})}>{c.viewSource}</a>
            </li>)}</ul>}
            <div className="mt-3 flex gap-4 text-sm">{(view.sourcePagination?.page??1)>1?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({sourcePage:(view.sourcePagination?.page??1)-1})}>{reviewCopy.previousPage}</a>:null}{view.sourcePagination?.hasMore?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({sourcePage:(view.sourcePagination?.page??1)+1})}>{reviewCopy.nextPage}</a>:null}</div>
          </section>
          {selectedSource?<><section aria-labelledby="jobs-heading" className={card}><h2 id="jobs-heading" className="font-display text-xl font-bold">{c.jobs}</h2>
            {!view.jobs.some(job=>job.jobType==="ingest")?<p className="mt-3 text-sm text-muted">{c.noJobs}</p>:<ul className="mt-3 flex flex-col gap-3">{view.jobs.filter(job=>job.jobType==="ingest").map((job) => <li key={job.id} className="border-t border-line pt-3 text-sm">
              <p className="font-semibold break-words">{job.sourceId}</p><p>{c.states[job.state] ?? c.notOnFile} · {date(job.createdAt)}</p>{job.errorCode?<p className="mt-1 text-no-text">{rulesError(job.errorCode)}</p>:null}
              <p>{c.recordedCredits}: {view.reservations.find(r=>r.jobId===job.id)?.actualCredits ?? c.notOnFile}</p>
              {!selectedSource?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({sourceId:job.sourceId??undefined})}>{c.viewSource}</a>:null}
              {selectedSource?.sourceId===job.sourceId&&view.reservations.some(r=>r.jobId===job.id&&!r.settledAt)&&(job.state==="uncertain"||job.state==="failed"||(job.state==="leased"&&job.leaseUntil&&new Date(job.leaseUntil)<new Date()))?<SettleReservationForm jobId={job.id}/>:null}
            </li>)}</ul>}
          </section>
          <section aria-labelledby="evidence-heading" className={card}><h2 id="evidence-heading" className="font-display text-xl font-bold">{c.evidence}</h2>
            {!view.snapshots.length?<p className="mt-3 text-sm text-muted">{c.noEvidence}</p>:<ul className="mt-3 flex flex-col gap-4">{view.snapshots.map((snapshot) => <li key={`${snapshot.sourceId}:${snapshot.hash}`} className="border-t border-line pt-3 text-sm">
              <p className="font-semibold break-words">{snapshot.sourceId}</p><p>{date(snapshot.fetchedAt)}</p><p className="mt-1 break-all font-mono text-xs">{c.hash}: {snapshot.hash}</p>
              <p className="mt-1">{Array.isArray(snapshot.pages)&&snapshot.pages.length?`${c.pages}: ${snapshot.pages.join(", ")}`:c.pageUnknown}</p>
              <a className="mt-2 inline-flex min-h-11 items-center text-brand underline" href={reviewHref({sourceId:snapshot.sourceId,hash:snapshot.hash})}>{c.snapshot}</a>
            </li>)}</ul>}
          </section></>:null}
        </div>
      </div>
    </main>
  </div>;
}
