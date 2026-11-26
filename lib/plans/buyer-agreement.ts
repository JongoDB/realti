import "server-only";
import type { RuleSourceView } from "../../components/realti/rule-source";
import type { Rule } from "../state-rules/model";
import type { Candidate, proposePlan } from "./proposals";

export type BuyerAgreementView = {
  stateRuleOnFile: boolean;
  stateTasks: { title: string; fullText: string; reason: string; source: RuleSourceView }[];
};
export type BuyerAgreementGuide = "buyer_agreement" | null;
type Proposal = ReturnType<typeof proposePlan>;

// Candidates already passed the shared RULES and Plan permission boundaries.
// This qualifies the state-rule notice without changing task eligibility.
export function presentBuyerAgreement(proposal: Proposal, sourceFor: (candidate: Candidate) => RuleSourceView): BuyerAgreementView {
  const view: BuyerAgreementView = { stateRuleOnFile: false, stateTasks: [] };
  for (const candidate of proposal.candidates) {
    if (candidate.originKind !== "rule") continue;
    const evaluated = proposal.evaluation.proposals.find(item => item.rule.ruleId === candidate.semanticKey && String(item.rule.version) === candidate.originVersion);
    if (!evaluated || evaluated.rule.topic !== "buyer_agreement" || evaluated.rule.effect.kind !== "task") continue;
    const fields = candidate.generatedFields, rule = evaluated.rule;
    view.stateTasks.push({ title: fields.title, fullText: fields.fullText, reason: fields.reason, source: sourceFor(candidate) });
    if (!evaluated.explanatoryOnly && rule.effectiveFrom !== null && ["law", "regulation", "public_form"].includes(rule.authorityKind)) view.stateRuleOnFile = true;
  }
  return view;
}

// Historical sources can still explain this subject while their live warning
// and the current-context state-rule notice remain independently visible.
export function buyerAgreementGuide(origin: Pick<Candidate, "originKind" | "semanticKey"> | null | undefined, pinned: Rule | null | undefined): BuyerAgreementGuide {
  if (origin?.originKind === "national" && origin.semanticKey === "buyer_agreement") return "buyer_agreement";
  return pinned?.topic === "buyer_agreement" && pinned.effect.kind === "task" ? "buyer_agreement" : null;
}
