import { buyerAgreementCopy as copy } from "@/lib/copy/buyer-agreement";
import type { BuyerAgreementView } from "@/lib/plans/buyer-agreement";
import { EvidenceDate, RuleSource, type RuleSourceView } from "../rule-source";
import { AskAgentQuestions } from "./ask-agent-questions";

export type { BuyerAgreementView } from "@/lib/plans/buyer-agreement";

export function BuyerAgreementGuide({ view, currentPin, household, hasActiveAgent }: { view: BuyerAgreementView; currentPin?: RuleSourceView["pin"]; household: boolean; hasActiveAgent: boolean }) {
  return <div className="grid min-w-0 gap-4">
    <section className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <h2 className="font-display text-[19px] font-bold tracking-[-0.02em]">{copy.nationalHeading}</h2>
      {copy.paragraphs.map((paragraph, index) => <p key={index} className="text-sm leading-relaxed">{paragraph}</p>)}
      <p className="text-sm"><a href={copy.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-4 hover:decoration-brand focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{copy.sourceLabel}</a> · {copy.checked} <EvidenceDate value={copy.checkedOn} /></p>
      {household && !hasActiveAgent ? <p className="text-sm leading-relaxed">{copy.noAgent}</p> : null}
      <p className="text-sm leading-relaxed">{copy.signedCopy}</p>
      {household ? <div><AskAgentQuestions /></div> : null}
    </section>
    <section className="grid min-w-0 gap-3">
      <h2 className="font-display text-[19px] font-bold tracking-[-0.02em]">{copy.stateHeading}</h2>
      {!view.stateRuleOnFile ? <p className="text-sm leading-relaxed">{copy.stateNotOnFile}</p> : null}
      {view.stateTasks.map((task, index) => {
        const isCurrentPin = currentPin && task.source.pin && currentPin.ruleId === task.source.pin.ruleId && currentPin.ruleVersion === task.source.pin.ruleVersion;
        return <article key={index} className="grid min-w-0 gap-3 rounded-card border border-line bg-surface p-4 lg:p-[18px]">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{task.title}</h3>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{task.reason}</p>
          {task.fullText && task.fullText !== task.title && task.fullText !== task.reason ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{task.fullText}</p> : null}
          {!isCurrentPin ? <RuleSource value={task.source} /> : null}
        </article>;
      })}
    </section>
  </div>;
}
