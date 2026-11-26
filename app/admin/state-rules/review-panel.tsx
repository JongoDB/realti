import { topics, roles } from "@/lib/state-rules/model";
import type { Rule } from "@/lib/state-rules/model";
import type { RuleReviewOverview, RuleReviewItemView, RuleReviewView, RuleReviewSummary, RuleReviewSourceDetail } from "@/lib/state-rules/review-types";
import { reviewCopy as c, ruleReviewError } from "@/lib/copy/state-rules";
import { ReviewActionForm } from "./review-forms";
import { SourceDiff } from "./source-diff";
import { RuleDiff } from "./rule-diff";
import { reviewHref } from "@/lib/state-rules/review-links";

export type ReviewFilters={state?:string;cause?:string;status?:string};
const card="min-w-0 rounded-card border border-line bg-surface p-[18px]";
const summaryList="mt-4 divide-y divide-line text-sm [&>li]:min-w-0 [&>li]:py-3 [&_h3]:break-words [&_h3]:font-semibold [&_p]:break-words [&_p]:text-muted [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:text-brand [&_a]:underline";
const date=(value:string|null)=>value?new Date(value).toISOString().replace("T"," ").replace(/\.\d{3}Z$/," UTC"):c.notOnFile;
const json=(value:unknown)=>JSON.stringify(value,null,2);
const money=(micros:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:6}).format(micros/1_000_000);
const budgetField={name:"budgetBucket",label:c.allowance,type:"select" as const,value:"monthly",options:[{value:"monthly",label:c.monthly},{value:"initial",label:c.initial}]};
function RuleContent({rule,label}:{rule:Rule|null;label:string}) {
  return <section className="min-w-0"><h4 className="font-semibold">{label}</h4>{rule?<dl className="mt-2 grid gap-1 text-sm">
    <dt className="font-semibold">{c.statement}</dt><dd className="break-words">{rule.statement}</dd><dt className="mt-2 font-semibold">{c.reason}</dt><dd className="break-words">{rule.reason}</dd>
    <dt className="mt-2 font-semibold">{c.scope}</dt><dd><pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{json(rule.scope)}</pre></dd><dt className="mt-2 font-semibold">{c.authority}</dt><dd>{rule.authorityKind}</dd><dt className="mt-2 font-semibold">{c.effectiveAt}</dt><dd className="break-words font-mono text-xs">{json(rule.effectiveAt)}</dd><dt className="mt-2 font-semibold">{c.condition}</dt><dd><pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{json(rule.appliesWhen)}</pre></dd>
    <dt className="mt-2 font-semibold">{c.effect}</dt><dd><pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{json(rule.effect)}</pre></dd>
    <dt className="mt-2 font-semibold">{c.effective}</dt><dd>{rule.effectiveFrom ?? c.notOnFile} — {rule.effectiveTo ?? c.notOnFile}</dd><dt className="font-semibold">{c.effectiveBasis}</dt><dd className="break-words">{rule.effectiveDateBasis}</dd><dt className="font-semibold">{c.verified}</dt><dd>{date(rule.lastVerifiedAt)}</dd>
  </dl>:<p className="mt-2 text-sm text-muted">{label===c.proposed?c.noProposedRule:c.noRule}</p>}</section>;
}
function Evidence({item}:{item:Pick<RuleReviewItemView,"citations"|"checks"|"history"|"findings"|"affectedVersions"|"affectedSteps">}) {
  return <div className="mt-4 flex min-w-0 flex-col gap-4 text-sm">
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1"><dt>{c.affectedVersions}</dt><dd>{item.affectedVersions}</dd><dt>{c.affectedSteps}</dt><dd>{item.affectedSteps}</dd></dl>
    <section><h4 className="font-semibold">{c.evidence}</h4>{!item.citations.length?<p className="mt-1 text-muted">{c.noEvidence}</p>:item.citations.map((citation,index)=><div key={`${citation.sourceId}:${index}`} className="mt-3 border-l-2 border-line pl-3">
      <a href={citation.sourceUrl} target="_blank" rel="noreferrer" className="break-all text-brand underline">{citation.sourceId}</a><p>{citation.publisher}</p>
      <blockquote className="my-2 whitespace-pre-wrap break-words">{citation.quote}</blockquote>
      <dl className="grid gap-1"><dt className="font-semibold">{c.locator}</dt><dd className="break-words">{citation.locator.section}{citation.locator.page!==null?` · ${citation.locator.page}`:""}</dd><dt className="font-semibold">{c.retrieved}</dt><dd>{date(citation.retrievedAt)}</dd><dt className="font-semibold">{c.evidenceHash}</dt><dd className="break-all font-mono text-xs">{citation.snapshotHash}</dd></dl><p className="mt-1">{citation.current?c.currentEvidence:c.staleEvidence}</p>
    </div>)}</section>
    <section><h4 className="font-semibold">{c.findings}</h4>{item.findings.length?<ul className="mt-2 space-y-2">{item.findings.map((finding,index)=><li key={index}><p className="break-words"><strong>{finding.field}</strong>: {finding.finding}</p>{finding.spans.map((span,i)=><p key={i} className="break-all font-mono text-xs">{span.sourceId} · {span.snapshotHash} · {span.start}–{span.end}</p>)}</li>)}</ul>:<p className="mt-1 text-muted">{c.noFindings}</p>}</section>
    <details><summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">{c.checks}</summary><ul className="space-y-3">{item.checks.map(check=><li key={check.id} className="border-t border-line pt-2"><p>{check.stage} · {check.result} · {date(check.checkedAt)}</p><p>{c.model}: {check.returnedModel ?? c.notOnFile}</p><p>{c.provider}: {check.provider ?? c.notOnFile}</p><p className="break-all font-mono text-xs">{c.contentHash}: {check.contentHash}</p><p className="break-all font-mono text-xs">{c.evidenceHash}: {check.evidenceHash}</p>{check.findings.map((finding,index)=><p key={index} className="break-words">{finding.field}: {finding.finding}</p>)}</li>)}</ul></details>
    <details><summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">{c.history}</summary>{item.history.length?<ol className="space-y-3">{item.history.map(event=><li key={event.id} className="border-t border-line pt-2"><p>{c.statuses[event.nextStatus]} · {date(event.createdAt)}</p><p className="break-words">{event.reason}</p><p>{event.actor} · {c.revision} {event.revision}</p></li>)}</ol>:<p>{c.noHistory}</p>}</details>
  </div>;
}
function Item({item,enabled}:{item:RuleReviewItemView;enabled:boolean}) {
  const target={itemId:item.id,expectedRevision:item.revision};
  // A source-change root retains its original target for editing and audit.
  // A retargeted proposal has its own candidate item and immutable identity.
  const currentRule=item.cause==="source_changed" ? item.candidate ?? item.currentRule : item.currentRule;
  const proposedRule=item.cause==="source_changed" ? null : item.candidate;
  return <li id={`review-${item.id}`} className={card}>
    <h3 className="font-display text-xl font-bold break-words">{item.ruleId} · {c.version} {item.version}</h3><p className="mt-1 text-sm text-muted">{c[item.state]} · {item.cause} · {date(item.createdAt)} · {c.revision} {item.revision}</p>
    {item.cause === "ambiguous_quote" ? <p className="mt-3 text-sm">{ruleReviewError(item.cause)}</p> : null}
    {item.redraftRequired ? <p className="mt-3 text-sm">{c.source_retarget_unavailable}</p> : null}
    <div className="mt-4 grid gap-4 xl:grid-cols-2"><RuleContent rule={currentRule} label={c.current}/>{item.proposalItemId?<section><h4 className="font-semibold">{c.proposed}</h4><a className="inline-flex min-h-11 items-center text-sm text-brand underline" href={reviewHref({item:item.proposalItemId})}>{c.viewProposed}</a></section>:<RuleContent rule={proposedRule} label={c.proposed}/>}</div>
    <RuleDiff currentRule={currentRule} candidate={proposedRule}/>
    <Evidence item={item}/>
    {item.sourceDiffs.map((diff,index)=><SourceDiff key={`${diff.sourceId}:${index}`} diff={diff}/>)}
    {item.dispositionReason?<p className="mt-3 break-words text-sm">{item.dispositionReason}</p>:null}
    {item.state==="pending"?<div className="mt-5 grid gap-5 border-t border-line pt-4 xl:grid-cols-2">
      {item.candidate||item.currentRule?<><div><p className="mb-3 text-sm text-muted">{c.candidateHelp}</p><ReviewActionForm operation="edit" target={target} label={c.saveCandidate} fields={[{name:"candidate",label:c.candidate,type:"textarea",required:true,value:json(item.candidate ?? item.currentRule)}]}/></div>
      <div className="flex flex-col gap-5"><ReviewActionForm operation="check" target={target} label={c.check} fields={[budgetField]} ai requestId={crypto.randomUUID()} disabled={!enabled}/><p className="text-sm text-muted">{c.exportHelp}</p><ReviewActionForm operation="export" target={target} label={c.export} fields={[{name:"release",label:c.release,type:"number",required:true}]}/></div></>:null}
      {item.kind!=="operational"?<ReviewActionForm operation="resolve" target={{...target,disposition:"resolved"}} label={c.resolve} fields={[{name:"reason",label:c.dispositionReason,type:"textarea",required:true}]}/>:null}
      <ReviewActionForm operation="resolve" target={{...target,disposition:"dismissed"}} label={c.dismiss} fields={[{name:"reason",label:c.dispositionReason,type:"textarea",required:true}]}/>
    </div>:null}
  </li>;
}
function LoadedRule({rule,enabled}:{rule:RuleReviewView;enabled:boolean}) {
  const target={ruleId:rule.ruleId,version:rule.version,expectedRevision:rule.revision};
  return <li className={card}><h3 className="font-display text-xl font-bold break-words">{rule.ruleId} · {c.version} {rule.version}</h3><p className="mt-1 text-sm">{c.statuses[rule.status]} · {rule.verificationBadge}</p>
    <div className="mt-4"><RuleContent rule={rule.rule} label={c.current}/></div><Evidence item={{...rule,findings:rule.checks.flatMap(check=>check.findings)}}/>
    <div className="mt-5 grid gap-5 border-t border-line pt-4 xl:grid-cols-2"><div><p className="mb-3 text-sm text-muted">{c.confirmHelp}</p>{!rule.eligibleToConfirm?<div className="mb-3 text-sm"><p className="font-semibold">{c.confirmBlocked}</p><ul>{rule.blockedReasons.map(reason=><li key={reason}>{ruleReviewError(reason)}</li>)}</ul></div>:null}<ReviewActionForm operation="confirm" target={target} label={c.confirm} disabled={!rule.eligibleToConfirm} fields={[{name:"basis",label:c.basis,type:"textarea",required:true}]}/></div>
      {rule.status!=="retired"?<ReviewActionForm operation="status" target={target} label={c.saveStatus} fields={[{name:"action",label:c.statusAction,type:"select",value:"needs-re-check",options:[{value:"needs-re-check",label:c.needsRecheck},{value:"restore-draft",label:c.restoreDraft},{value:"retire",label:c.retire}]},{name:"reason",label:c.statusReason,type:"textarea",required:true},{name:"replacementRuleId",label:c.replacement}]}/>:null}
      <ReviewActionForm operation="check" target={target} label={c.check} fields={[budgetField]} disabled={!enabled||rule.status==="retired"} ai requestId={crypto.randomUUID()}/>
    </div>
  </li>;
}
function summaryRow(item:RuleReviewSummary) {
  return <li key={`${item.id}:${item.revision}`} id={`review-${item.id}`}><h3>{item.ruleId} · {c.version} {item.version}</h3><p>{c[item.state]} · {item.cause} · {date(item.createdAt)}</p>
    {item.cause==="ambiguous_quote"?<p className="mt-3 text-sm">{ruleReviewError(item.cause)}</p>:null}
    {item.redraftRequired?<p className="mt-3 text-sm">{c.source_retarget_unavailable}</p>:null}
    {item.state==="pending"?<a href={reviewHref({item:item.id})}>{c.viewReview}</a>:null}
    {item.proposalItemId?<a className="ml-4" href={reviewHref({item:item.proposalItemId})}>{c.viewProposed}</a>:null}
    {item.dispositionReason?<p className="mt-3 break-words text-sm">{item.dispositionReason}</p>:null}</li>;
}
function PageLinks({filters,page,hasMore,history=false,param}:{filters:ReviewFilters;page:number;hasMore:boolean;history?:boolean;param?:"rulePage"}) {
  const key=param??(history?"historyPage":"page");
  return <div className="mt-3 flex gap-4 text-sm">{page>1?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({...filters,[key]:page-1})}>{c.previousPage}</a>:null}{hasMore?<a className="inline-flex min-h-11 items-center text-brand underline" href={reviewHref({...filters,[key]:page+1})}>{c.nextPage}</a>:null}</div>;
}
export function RuleReviewPanel({view,filters,detail,selectedRule,selectedSource,showDraft=false}:{view:RuleReviewOverview;filters:ReviewFilters;detail?:RuleReviewItemView|null;selectedRule?:RuleReviewView|null;selectedSource?:RuleReviewSourceDetail|null;showDraft?:boolean}) {
  const stateOf=(item:RuleReviewSummary)=>item.regionState ?? item.ruleId.split(".")[0];
  const matches=(item:RuleReviewSummary)=>(!filters.state||stateOf(item)===filters.state)&&(!filters.cause||item.cause===filters.cause)&&(!filters.status||item.state===filters.status);
  const items=view.queue.filter(item=>item.state==="pending"&&matches(item));
  const history=(view.history??view.queue.filter(item=>item.state!=="pending")).filter(matches);
  const selected=detail?.state==="pending"?detail:null;
  const states=[...new Set([...view.queue,...history].map(stateOf))].sort();const causes=[...new Set([...view.queue,...history].map(item=>item.cause))].sort();
  return <section aria-labelledby="review-heading" className="mt-8 min-w-0"><h2 id="review-heading" className="font-display text-2xl font-bold">{c.title}</h2><p className="mt-2 text-sm text-muted">{c.intro}</p>
    <section aria-labelledby="ai-budget-heading" className={`${card} mt-4`}><h3 id="ai-budget-heading" className="font-display text-xl font-bold">{c.aiBudget}</h3><p className="mt-2 text-sm">{view.live.enabled?c.aiOn:c.aiOff}</p>
      {view.live.path==="gateway_zdr"||view.live.disabledReasons.some(reason=>reason.includes("gateway"))?<p className="mt-2 text-sm">{c.gatewayClosed}</p>:null}
      <ul className="mt-2 space-y-1 text-sm">{view.live.disabledReasons.map(reason=><li key={reason}>{ruleReviewError(reason)}</li>)}</ul>
      <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-sm"><dt>{c.initial} · {c.used}</dt><dd>{money(view.budgets.initial.usedMicros)} / {money(view.budgets.initial.capMicros)}</dd><dt>{c.monthly} · {view.budgets.monthly.period}</dt><dd>{money(view.budgets.monthly.usedMicros)} / {money(view.budgets.monthly.capMicros)}</dd></dl>
    </section>
    <section aria-labelledby="initial-drafting-heading" className={`${card} mt-4`}><h3 id="initial-drafting-heading" className="font-display text-xl font-bold">{c.closeInitial}</h3><p className="mt-2 text-sm text-muted">{c.closeInitialHelp}</p><div className="mt-4 grid gap-5 md:grid-cols-3">{["PA","MD","NC"].map(state=>(view.budgets.initial.closedStates ?? []).includes(state)?<p key={state} className="text-sm">{c.initialClosed(state)}</p>:<ReviewActionForm key={state} operation="close-initial" target={{state}} label={c.closeInitialFor(state)} fields={[{name:"reason",label:c.closeInitialReason,type:"textarea",required:true,maxLength:2000}]}/>)}</div></section>
    {showDraft||selectedSource?<DraftRuleForm view={view} selectedSource={selectedSource}/>:<section aria-labelledby="draft-rule-heading" className={`${card} mt-4`}><h3 id="draft-rule-heading" className="font-display text-xl font-bold">{c.draft}</h3><p className="mt-2 text-sm text-muted">{c.candidateHelp}</p><a className="inline-flex min-h-11 items-center text-sm text-brand underline" href={reviewHref({draft:1})}>{c.draft}</a></section>}
    <form action="/admin/state-rules" aria-label={c.filters} className={`${card} mt-4 grid gap-4 md:grid-cols-4`}>
      {[{name:"state",label:c.state,values:states},{name:"cause",label:c.cause,values:causes},{name:"status",label:c.status,values:["pending","resolved","dismissed"]}].map(field=><div key={field.name}><label htmlFor={`filter-${field.name}`} className="text-sm font-semibold">{field.label}</label><select id={`filter-${field.name}`} name={field.name} defaultValue={filters[field.name as keyof ReviewFilters] ?? ""} className="mt-1.5 min-h-11 w-full rounded-control border border-line bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand"><option value="">{c.all}</option>{field.values.map(value=><option key={value} value={value}>{field.name==="status"?c[value as "pending"|"resolved"|"dismissed"]:value}</option>)}</select></div>)}
      <div className="flex items-end gap-3"><button type="submit" className="min-h-11 rounded-control bg-brand px-4 text-sm font-semibold text-white">{c.apply}</button><a href="/admin/state-rules" className="inline-flex min-h-11 items-center text-sm text-brand underline">{c.clear}</a></div>
    </form>
    {selected?<><a className="mt-4 inline-flex min-h-11 items-center text-sm text-brand underline" href="/admin/state-rules">{c.backToReview}</a><ul className="mt-3"><Item key={`${selected.id}:${selected.revision}`} item={selected} enabled={view.live.enabled}/></ul></>:null}
    {!items.length&&!selected?<p className={`${card} mt-4 text-sm`}>{c.empty}</p>:<ul className={summaryList}>{items.filter(item=>item.id!==selected?.id).map(summaryRow)}</ul>}
    <PageLinks filters={filters} page={view.pagination?.page??1} hasMore={view.pagination?.hasMore??false}/>
    <details className="mt-5" open={filters.status==="resolved"||filters.status==="dismissed"||(view.pagination?.historyPage??1)>1}><summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">{c.reviewHistory}</summary><ul className={summaryList}>{history.map(summaryRow)}</ul><PageLinks filters={filters} page={view.pagination?.historyPage??1} hasMore={view.pagination?.historyHasMore??false} history/></details>
    <section aria-labelledby="loaded-rules-heading" className="mt-6"><h3 id="loaded-rules-heading" className="font-display text-xl font-bold">{c.manual}</h3><ul className="mt-3 flex flex-col gap-5">{selectedRule?<LoadedRule key={`${selectedRule.ruleId}:${selectedRule.version}:${selectedRule.revision}`} rule={selectedRule} enabled={view.live.enabled}/>:null}{view.rules.filter(rule=>rule.ruleId!==selectedRule?.ruleId||rule.version!==selectedRule?.version).map(rule=><li key={`${rule.ruleId}:${rule.version}`} className={card}><h3 className="font-display text-xl font-bold break-words">{rule.ruleId} · {c.version} {rule.version}</h3><p className="mt-1 text-sm">{c.statuses[rule.status]} · {rule.verificationBadge}</p><a className="inline-flex min-h-11 items-center text-sm text-brand underline" href={reviewHref({ruleId:rule.ruleId,version:rule.version})}>{c.viewRule}</a></li>)}</ul><PageLinks filters={filters} page={view.pagination?.rulePage??1} hasMore={view.pagination?.rulesHasMore??false} param="rulePage"/></section>
    <Corrections view={view}/><section aria-labelledby="ai-jobs-heading" className={`${card} mt-6`}><h3 id="ai-jobs-heading" className="font-display text-xl font-bold">{c.jobs}</h3>{!view.jobs.length?<p className="mt-2 text-sm text-muted">{c.noJobs}</p>:<><p className="mt-2 text-sm text-muted">{c.retryHelp}</p><ul className="mt-3 space-y-3">{view.jobs.map(job=><li key={job.id} className="border-t border-line pt-3 text-sm"><p className="break-all">{job.id}</p><p>{job.stage} · {job.state} · {date(job.createdAt)}</p><p>{c.attempts}: {job.attempts}</p><p>{c.reserved}: {money(job.reservedCostMicros)} · {c.actual}: {job.actualCostMicros===null?c.notOnFile:money(job.actualCostMicros)}</p>{job.code?<p>{ruleReviewError(job.code)}</p>:null}
      {job.state==="failed"||job.state==="uncertain"?<div className="mt-3 flex flex-col gap-4">{!job.settled?<><p className="text-muted">{c.settleAIHelp}</p><ReviewActionForm operation="settle" target={{jobId:job.id}} label={c.settleAI} fields={[{name:"actualCostUsd",label:c.actualCostUsd,required:true}]}/></>:null}<ReviewActionForm operation="retry" target={{jobId:job.id}} label={c.retryJob} disabled={!view.live.enabled||!job.settled||job.attempts>=3}/></div>:null}
      </li>)}</ul></>}</section>
  </section>;
}
function Corrections({view}:{view:RuleReviewOverview}) {
  return <section aria-labelledby="corrections-heading" className={`${card} mt-6`}><h3 id="corrections-heading" className="font-display text-xl font-bold">{c.corrections}</h3><p className="mt-2 text-sm text-muted">{c.correctionHelp}</p>{!view.corrections.length?<p className="mt-2 text-sm text-muted">{c.noCorrections}</p>:<ul className="mt-3 space-y-4">{view.corrections.map(item=><li key={item.id} className="border-t border-line pt-3 text-sm"><p className="font-semibold break-words">{item.ruleId} · {c.version} {item.version}</p><dl className="mt-2 grid gap-1"><dt>{c.correctionRole}</dt><dd>{item.submitterRole ?? c.notOnFile}</dd><dt>{c.category}</dt><dd>{item.category}</dd><dt>{c.field}</dt><dd className="break-words">{item.field ?? c.notOnFile}</dd><dt>{c.suggestedValue}</dt><dd className="break-words font-mono">{json(item.suggestedValue)}</dd><dt>{c.status}</dt><dd>{item.state}</dd></dl>{item.sourceId?<p className="mt-2 break-words">{c.source}: {item.sourceId}</p>:null}{item.locator?<p className="break-words font-mono text-xs">{c.locator}: {json(item.locator)}</p>:null}{item.dispositionReason?<p className="mt-2 break-words">{item.dispositionReason}</p>:null}
      {item.state==="pending"?<div className="mt-4 grid gap-4 xl:grid-cols-2"><ReviewActionForm operation="resolve" target={{itemId:item.id,expectedRevision:item.revision,disposition:"resolved"}} label={c.resolve} fields={[{name:"reason",label:c.dispositionReason,type:"textarea",required:true}]}/><ReviewActionForm operation="resolve" target={{itemId:item.id,expectedRevision:item.revision,disposition:"dismissed"}} label={c.dismiss} fields={[{name:"reason",label:c.dispositionReason,type:"textarea",required:true}]}/></div>:null}
      </li>)}</ul>}</section>;
}
function DraftRuleForm({view,selectedSource}:{view:RuleReviewOverview;selectedSource?:RuleReviewSourceDetail|null}) {
  const current=view.sources.slice(0,30);
  const selected=selectedSource?.current&&!selectedSource.referenceOnly&&selectedSource.paragraphCount>0?{sourceId:selectedSource.sourceId,snapshotHash:selectedSource.snapshotHash,paragraphCount:selectedSource.paragraphCount}:null;
  const pickerView={...view,sources:selected?[selected,...current.filter(source=>source.sourceId!==selected.sourceId).slice(0,29)]:current};
  return <section aria-labelledby="draft-rule-heading" className={`${card} mt-4`}><h3 id="draft-rule-heading" className="font-display text-xl font-bold">{c.draft}</h3><p className="mt-2 text-sm text-muted">{c.draftHelp}</p><p className="mt-2 text-sm text-muted">{c.candidateHelp}</p>
    <DraftFields view={pickerView}/>
    <details className="mt-3" open={!!selectedSource}><summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">{c.paragraphs}</summary><ul className="space-y-4">{view.sources.map(source=><li key={`${source.sourceId}:${source.snapshotHash}`}><p className="font-semibold break-words">{source.sourceId}</p><p className="break-all font-mono text-xs">{source.snapshotHash}</p><a className="inline-flex min-h-11 items-center text-sm text-brand underline" href={reviewHref({sourceId:source.sourceId,hash:source.snapshotHash})}>{c.viewSource}</a></li>)}</ul>{selectedSource?<div className="mt-4"><h4 className="font-semibold break-words">{selectedSource.sourceId}</h4><p className="break-all font-mono text-xs">{selectedSource.snapshotHash}</p><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words font-mono text-xs [overflow-wrap:anywhere]"><span>{selectedSource.text}</span></pre><ol className="mt-2 space-y-2 text-sm">{selectedSource.paragraphs.map(paragraph=><li key={paragraph.index} value={paragraph.index} className="whitespace-pre-wrap break-words">{paragraph.index}. {paragraph.text}</li>)}</ol></div>:null}</details>
  </section>;
}
function DraftFields({view}:{view:RuleReviewOverview}) {
  // The action accepts public schema fields only and reselects paragraph text in DB.
  return <ReviewActionForm operation="draft" target={{}} label={c.draft} sourceOptions={view.sources.map(source=>({sourceId:source.sourceId,snapshotHash:source.snapshotHash,paragraphCount:source.paragraphCount}))} fields={[
    {name:"ruleId",label:c.ruleId,required:true,maxLength:200},{name:"version",label:c.version,type:"number",value:"1",required:true},{name:"state",label:c.state,required:true,maxLength:2},
    {name:"topic",label:c.topic,type:"select",value:topics[0],options:topics.map(value=>({value,label:value.replaceAll("_"," ")}))},
    {name:"phase",label:c.phase,type:"select",value:"pre_offer",options:["pre_offer","under_contract","closing","post_close"].map(value=>({value,label:value.replaceAll("_"," ")}))},
    {name:"askRole",label:c.askRole,type:"select",value:roles[0],options:roles.map(value=>({value,label:value}))},
    {name:"effectKind",label:c.effectKind,type:"select",value:"task",options:["task","period","fee","tax","fact"].map(value=>({value,label:value}))},
    {name:"facts",label:c.facts,type:"textarea",value:"[]",required:true},budgetField
  ]} disabled={!view.live.enabled||!view.sources.length} ai requestId={crypto.randomUUID()}/>;
}
