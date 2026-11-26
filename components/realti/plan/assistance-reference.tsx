import type { AssistanceReferenceView } from "@/lib/assistance-programs/types";
import { cashToCloseCopy as copy } from "@/lib/copy/cash-to-close";
import { planCopy } from "@/lib/copy/plan";
import { formatMoney } from "@/lib/money";
import { EvidenceDate, RuleSource } from "../rule-source";

const linkClass="inline-flex min-h-11 min-w-0 items-center text-brand underline underline-offset-4 focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
export function AssistanceReference({ view }: { view: AssistanceReferenceView }) {
  const county=view.county;
  const agencyLabel=view.agencyLabel??"PHFA";
  const tableSource=county?.sources.find(source=>source.available&&source.url);
  const limits=county?.effectiveFrom?county.limits:null;
  const programMissing=!view.noHome&&(!view.programs.length||view.programs.some(program=>!program.stale&&!program.summary&&!program.publicCriteria.length&&!program.fallbackUrl));
  return <section className="grid min-w-0 gap-5 break-words [overflow-wrap:anywhere]">
    <header className="grid gap-2">
      <h2 className="font-display text-[23px] font-bold">{copy.assistanceTitle}</h2>
      <p className="text-sm font-semibold">{copy.publishedCriteria}</p>
      {view.eligibilityNotice?<p className="text-sm leading-relaxed">{view.eligibilityNotice}</p>:null}
      <p className="text-sm leading-relaxed text-muted">{planCopy.aiNotice}</p>
      {view.noHome?<p className="text-sm">{copy.noHome}</p>:null}
      {view.automation&&view.automation!=="current"?<p className="text-sm text-muted">{view.automation==="disabled"?copy.automationDisabled:copy.automationOverdue}</p>:null}
      {view.notices.length?<ul className="grid gap-2 text-sm">{view.notices.map((notice,index)=><li key={index}>{notice}</li>)}</ul>:null}
    </header>
    {county||view.eligibilityNotice?<section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <h3 className="font-display text-[19px] font-bold">{copy.countyLimits}{county?` · ${county.name}`:""}</h3>
      {limits?<dl className="grid min-w-0 gap-3">{[
        [copy.incomeOneTwo,limits.incomeLimitOneTwoCents],
        [copy.incomeThreePlus,limits.incomeLimitThreePlusCents],
        [copy.purchasePrice,limits.purchasePriceLimitCents],
      ].map(([label,amount])=><div key={label} className="grid gap-1 border-t border-line pt-3">
        <dt className="text-sm text-muted">{label}</dt><dd className="grid min-w-0 gap-1">
          {tableSource?.url?<a href={tableSource.url} target="_blank" rel="noopener noreferrer" className={`${linkClass} w-fit font-semibold`}>{formatMoney(amount as number)}</a>:<span className="font-semibold">{formatMoney(amount as number)}</span>}
          <span className="text-sm text-muted">{copy.confirmLimitsFor(agencyLabel)}</span>
        </dd>
      </div>)}</dl>:<p className="text-sm">{copy.countyMissingFor(agencyLabel)}</p>}
      {county?<>
        <p className="text-sm text-muted">{copy.effectiveReservations} <EvidenceDate value={county.effectiveFrom}/> · {copy.checked} <EvidenceDate value={county.checkedAt}/></p>
        {county.qualifications.length?<ul className="grid gap-2 text-sm">{county.qualifications.map((qualification,index)=><li key={index}>{qualification}</li>)}</ul>:null}
        {county.sources.map((source,index)=><RuleSource key={index} value={source} showGuidance={false}/>)}
      </>:null}
    </section>:null}
    {view.programs.map(program=><article key={program.id} className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <h3 className="font-display text-[19px] font-bold">{program.name}</h3>
      {program.stale?<p className="text-sm">{copy.recheckFor(agencyLabel)}</p>:<>
        {program.summary?<p className="text-sm leading-relaxed">{program.summary}</p>:null}
        {program.publicCriteria.length?<ul className="grid gap-2 text-sm">{program.publicCriteria.map((criterion,index)=><li key={index}>{criterion}</li>)}</ul>:null}
      </>}
      <a href={program.fallbackUrl??program.url} target="_blank" rel="noopener noreferrer" className={`${linkClass} w-fit text-sm`}>{program.fallbackUrl?copy.officialFallback:copy.officialDetails}</a>
      {program.fallbackUrl&&!program.summary&&!program.publicCriteria.length?<p className="text-sm text-muted">{copy.detailsMissingFor(agencyLabel)}</p>:null}
      {program.sources.map((source,index)=><RuleSource key={index} value={source} showGuidance={false}/>)}
    </article>)}
    {programMissing?<p className="text-sm">{copy.programMissing}</p>:<p className="text-sm text-muted">{planCopy.ask("lender")}</p>}
    {!view.noHome?<p className="text-sm text-muted">{copy.localMissing}</p>:null}
  </section>;
}
