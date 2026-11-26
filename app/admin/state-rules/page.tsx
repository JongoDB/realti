import Link from "next/link";
import { SiteHeader } from "@/components/realti/site-header";
import { rulesCopy as c,rulesError } from "@/lib/copy/state-rules";
import { requireRulesAdmin,rulesOverview } from "@/lib/state-rules/admin";
import { rulesReviewOverview } from "@/lib/state-rules/review-admin";
import { RuleReviewPanel } from "./review-panel";
import { rulePdfMaxPages } from "@/lib/limits";
import { IngestSourceForm,RegisterSourceForm,SettleReservationForm } from "./source-forms";
import { sourceCheckWindow } from "@/lib/state-rules/freshness";

export const maxDuration=180;
export const dynamic="force-dynamic";
const date=(value:Date|null) => value ? new Date(value).toISOString().replace("T"," ").replace(/\.\d{3}Z$/," UTC"):c.notOnFile;
const card="rounded-card border border-line bg-surface p-[18px]";
export default async function RulesAdminPage({searchParams}: {searchParams?:Promise<Record<string,string|string[]|undefined>>} = {}) {
  const session=await requireRulesAdmin();
  const view=await rulesOverview();
  const review=await rulesReviewOverview();
  const now=new Date();
  const sources=view.sources.map(source=>({...source,checkWindow:sourceCheckWindow(source,now)}));
  const params=await searchParams ?? {};
  const filters={state:typeof params.state==="string"?params.state:undefined,cause:typeof params.cause==="string"?params.cause:undefined,status:typeof params.status==="string"?params.status:undefined};
  return <div className="min-h-dvh">
    <SiteHeader user={{id:session.user.id,name:session.user.name,email:session.user.email}}/>
    <main className="mx-auto w-full max-w-[1280px] px-4 pb-10 lg:px-8 lg:pt-4 lg:pb-16">
      <Link href="/" className="inline-flex min-h-11 items-center font-semibold text-brand">{c.back}</Link>
      <h1 className="font-display text-[34px] leading-tight font-bold tracking-[-0.035em] text-ink lg:text-[40px]">{c.title}</h1>
      <p className="mt-2 text-muted">{c.intro}</p>
      <RuleReviewPanel view={review} filters={filters}/>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="budget-heading" className={card}>
            <h2 id="budget-heading" className="font-display text-xl font-bold">{c.budget}</h2>
            <p className="mt-2 text-sm">{view.enabled?c.enabled:c.disabled}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><dt>{c.period}</dt><dd>{view.period}</dd><dt>{c.usage}</dt><dd>{view.usage}</dd><dt>{c.cap}</dt><dd>{view.cap}</dd><dt>{c.demand}</dt><dd>{view.sources.reduce((n,s) => n+(s.maxPdfPages ?? rulePdfMaxPages)+1,0)}</dd></dl>
          </section>
          <section aria-labelledby="register-heading" className={card}>
            <h2 id="register-heading" className="mb-4 font-display text-xl font-bold">{c.register}</h2>
            <RegisterSourceForm existingDemand={view.sources.reduce((n,s) => n+(s.maxPdfPages ?? rulePdfMaxPages)+1,0)}/>
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="sources-heading"><h2 id="sources-heading" className="mb-3 font-display text-xl font-bold">{c.registered}</h2>
            {!sources.length?<p className={card}>{c.empty}</p>:<ul className="flex flex-col gap-3">{sources.map((source) => <li key={source.id} className={card}>
              <h3 className="font-semibold break-words">{source.sourceId}</h3><a className="mt-1 block text-sm break-all text-brand underline" href={source.canonicalUrl} rel="noreferrer" target="_blank">{source.canonicalUrl}</a>
              <p className="mt-2 text-sm">{source.publisher}</p><p className="mt-1 text-sm text-muted">{source.permissionNotes}</p>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt>{c.health}</dt><dd>{source.checkWindow.overdue?c.overdue:(c.states[source.health] ?? c.notOnFile)}</dd>
                <dt>{c.attempted}</dt><dd className="break-words">{date(source.lastAttemptAt)}</dd><dt>{c.retrieved}</dt><dd>{date(source.lastSuccessAt)}</dd><dt>{c.due}</dt><dd>{date(source.checkWindow.deadline)}</dd>
                <dt>{c.projected}</dt><dd>{(source.maxPdfPages ?? rulePdfMaxPages)+1} {c.credits}</dd>
              </dl><p className="mt-3 text-xs text-muted">{c.ingestHelp}</p>
              <IngestSourceForm key={`${source.sourceId}:${source.lastAttemptAt?.toISOString()}`} sourceId={source.sourceId} lastAttemptAt={source.lastAttemptAt?.toISOString() ?? null} requestId={crypto.randomUUID()} enabled={view.enabled}/>
            </li>)}</ul>}
          </section>
          <section aria-labelledby="jobs-heading" className={card}><h2 id="jobs-heading" className="font-display text-xl font-bold">{c.jobs}</h2>
            {!view.jobs.some(job=>job.jobType==="ingest")?<p className="mt-3 text-sm text-muted">{c.noJobs}</p>:<ul className="mt-3 flex flex-col gap-3">{view.jobs.filter(job=>job.jobType==="ingest").map((job) => <li key={job.id} className="border-t border-line pt-3 text-sm">
              <p className="font-semibold break-words">{job.sourceId}</p><p>{c.states[job.state] ?? c.notOnFile} · {date(job.createdAt)}</p>{job.errorCode?<p className="mt-1 text-no-text">{rulesError(job.errorCode)}</p>:null}
              <p>{c.recordedCredits}: {view.reservations.find(r=>r.jobId===job.id)?.actualCredits ?? c.notOnFile}</p>
              {view.reservations.some(r=>r.jobId===job.id&&!r.settledAt)&&(job.state==="uncertain"||job.state==="failed"||(job.state==="leased"&&job.leaseUntil&&new Date(job.leaseUntil)<new Date()))?<SettleReservationForm jobId={job.id}/>:null}
            </li>)}</ul>}
          </section>
          <section aria-labelledby="evidence-heading" className={card}><h2 id="evidence-heading" className="font-display text-xl font-bold">{c.evidence}</h2>
            {!view.snapshots.length?<p className="mt-3 text-sm text-muted">{c.noEvidence}</p>:<ul className="mt-3 flex flex-col gap-4">{view.snapshots.map((snapshot) => <li key={`${snapshot.sourceId}:${snapshot.hash}`} className="border-t border-line pt-3 text-sm">
              <p className="font-semibold break-words">{snapshot.sourceId}</p><p>{date(snapshot.fetchedAt)}</p><p className="mt-1 break-all font-mono text-xs">{c.hash}: {snapshot.hash}</p>
              <p className="mt-1">{Array.isArray(snapshot.pages)&&snapshot.pages.length?`${c.pages}: ${snapshot.pages.join(", ")}`:c.pageUnknown}</p>
              <details className="mt-2"><summary className="cursor-pointer text-brand">{c.snapshot}</summary><pre className="mt-2 max-h-96 overflow-auto text-xs whitespace-pre-wrap break-words">{snapshot.text}</pre></details>
            </li>)}</ul>}
          </section>
        </div>
      </div>
    </main>
  </div>;
}
