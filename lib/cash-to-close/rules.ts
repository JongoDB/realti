import "server-only";
// Internal calculation for already-authorized server input; no user path calls this module until RLT-48 PR2.
import type { Rule } from "../state-rules/model";
import { ruleCitations } from "../state-rules/review-evidence";
import type { TaxLine } from "../state-rules/taxes";
import type { TaxCostCategoryKey } from "./categories";
import type { GuidanceInput, SourceRef } from "./model";

type Fee = Extract<Rule["effect"], { kind: "fee" }>;
type Tax = Extract<Rule["effect"], { kind: "tax" }>;
export type RuleSource = Rule["citations"][number] & {
  url: string | null; publisher: string | null; retrievedAt: string | null;
};
export type RuleCostLine = {
  id: string; category: TaxCostCategoryKey; componentId: string;
  lowCents: number; highCents: number; timing: "settlement";
  ruleId: string; version: number; citations: Rule["citations"]; sourceRef?: SourceRef;
};
export type RuleReference = {
  kind: "tax" | "fee"; ruleId: string; version: number; statement: string; reason: string;
  citations: Rule["citations"]; authorityKind: Rule["authorityKind"]; status: Rule["status"];
  sources: RuleSource[];
  // Each liabilityOverride.citationIndex remains local to this exemption's citations.
  exemptions: Pick<Tax["exemptions"][number], "exemptionId" | "citations" | "liabilityOverride">[];
  effectiveFrom: string | null; effectiveTo: string | null; verifiedAt: string | null; warnings: string[];
  componentId: string | null; taxKind: TaxLine["taxKind"] | null; scope: Rule["scope"];
  combination: TaxLine["combination"] | null; effectiveOn: string | null;
  ordinaryCents: number | null; amountCents: number | null; buyerCents: number | null; sellerCents: number | null;
  allocationBasis: TaxLine["allocationBasis"] | null; statutoryLiability: TaxLine["statutoryLiability"];
  customarySplit: TaxLine["customarySplit"]; possible: TaxLine["possible"]; appliedExemption: string | null;
  negotiatedBuyerBpsFact: string | null; assumptions: string[]; gaps: string[]; conflicts: string[]; questions: string[];
  fee: (Pick<Fee, "recipient" | "refundable" | "creditedAtClosing" | "paymentPeriodRuleId"> & { amountCents: number | null }) | null;
  monetaryGuidanceAllowed: boolean; included: boolean;
};
export type RuleCosts = { lines: RuleCostLine[]; references: RuleReference[]; gaps: string[]; guidanceGaps?: string[] };
const unique = (values: string[]) => [...new Set(values)];
const unavailable = "State and local taxes and fees: Not on file · Ask your title company";
export const ruleFeeGap = (ruleId: string, version: number) =>
  `Not on file: confirm buyer allocation and payment timing for rule fee ${ruleId} version ${version} with your title company.`;
const categories: Record<TaxLine["taxKind"], TaxCostCategoryKey> = {
  transfer: "transfer_taxes", recordation: "recordation_taxes", excise: "excise_taxes",
};
function reference(rule: Rule, allowed: boolean, packs: GuidanceInput["packs"]): RuleReference {
  // Only tax/fee proposals reach this adapter; no period/calendar citations are added.
  const citations = structuredClone(ruleCitations(rule));
  const sources = citations.map(citation => {
    const source = packs.flatMap(pack => pack.sources).find(source => source.sourceId === citation.sourceId &&
      source.snapshots.some(snapshot => snapshot.hash === citation.snapshotHash));
    const snapshot = source?.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash);
    return { ...citation, url: source?.url ?? null, publisher: source?.publisher ?? null, retrievedAt: snapshot?.retrievedAt ?? null };
  });
  return { kind: rule.effect.kind === "tax" ? "tax" : "fee", ruleId: rule.ruleId, version: rule.version,
    statement: rule.statement, reason: rule.reason, citations, sources, authorityKind: rule.authorityKind,
    exemptions: rule.effect.kind === "tax" ? rule.effect.exemptions.map(({ exemptionId, citations, liabilityOverride }) =>
      structuredClone({ exemptionId, citations, liabilityOverride })) : [],
    status: rule.status, effectiveFrom: rule.effectiveFrom, effectiveTo: rule.effectiveTo, verifiedAt: rule.lastVerifiedAt,
    warnings: rule.status === "needs-re-check" || rule.status === "retired" ? [rule.status] : [],
    componentId: rule.effect.kind === "tax" ? rule.effect.componentId : null,
    taxKind: rule.effect.kind === "tax" ? rule.effect.taxKind : null, scope: structuredClone(rule.scope),
    combination: rule.effect.kind === "tax" ? structuredClone(rule.effect.combination) : null,
    effectiveOn: null, ordinaryCents: null, amountCents: null, buyerCents: null, sellerCents: null,
    allocationBasis: null, statutoryLiability: rule.effect.kind === "tax" ? structuredClone(rule.effect.liability) : null,
    customarySplit: rule.effect.kind === "tax" ? structuredClone(rule.effect.customarySplit) : null,
    possible: [], appliedExemption: null, negotiatedBuyerBpsFact: rule.effect.kind === "tax" ? rule.effect.negotiatedBuyerBpsFact : null,
    assumptions: [], gaps: [], conflicts: [], questions: [], fee: null, monetaryGuidanceAllowed: allowed, included: false };
}

export function projectRuleCosts(guidance: GuidanceInput): RuleCosts {
  const { evaluation, monetaryGuidanceAllowed: allowed } = guidance;
  if (!evaluation) return { lines: [], references: [], gaps: [unavailable], guidanceGaps: [] };
  const gaps = [...evaluation.taxes?.gaps ?? [], ...evaluation.taxes?.conflicts ?? []];
  if (evaluation.taxes === null) gaps.push(unavailable);
  const guidanceGaps: string[] = [];
  // Gap IDs identify monetary work; their text is retained rather than parsed.
  const monetaryIds = new Set(guidance.packs.flatMap(pack => pack.rules)
    .filter(rule => rule.effect.kind === "tax" || rule.effect.kind === "fee").map(rule => rule.ruleId));
  for (const gap of evaluation.gaps) (gap.ruleId && monetaryIds.has(gap.ruleId) ? gaps : guidanceGaps).push(gap.text);
  if (!allowed) gaps.push(unavailable);
  const lines: RuleCostLine[] = [], references: RuleReference[] = [];
  const combined = evaluation.taxes?.lines ?? [];
  for (const proposal of evaluation.proposals) {
    const rule = proposal.rule, effect = rule.effect;
    if (effect.kind !== "tax" && effect.kind !== "fee") continue;
    const current = allowed && rule.status !== "needs-re-check" && rule.status !== "retired";
    const row = reference(rule, current, guidance.packs);
    if (effect.kind === "tax") {
      // Replacements/conflicts have already been applied by RULES. Original
      // proposal calculations must never restore an excluded contribution.
      const line = combined.find(line => line.componentId === effect.componentId);
      row.included = current && line !== undefined;
      if (line) {
        row.scope = structuredClone(line.scope); row.combination = structuredClone(line.combination);
        row.gaps = [...line.gaps]; row.conflicts = [...line.conflicts]; row.questions = [...line.questions];
        row.warnings = unique([...row.warnings, ...line.gaps, ...line.conflicts]);
        if (current) {
          row.effectiveOn = line.effectiveOn; row.allocationBasis = line.allocationBasis;
          row.statutoryLiability = structuredClone(line.statutoryLiability); row.customarySplit = structuredClone(line.customarySplit);
          row.assumptions = [...line.assumptions];
          row.ordinaryCents = line.ordinaryCents; row.amountCents = line.amountCents;
          row.buyerCents = line.buyerCents; row.sellerCents = line.sellerCents;
          row.possible = structuredClone(line.possible); row.appliedExemption = line.appliedExemption;
        }
      }
    } else {
      const calculation = proposal.calculation;
      const amount = current && calculation && "amountCents" in calculation ? calculation.amountCents : null;
      row.fee = { amountCents: amount, recipient: effect.recipient, refundable: effect.refundable,
        creditedAtClosing: effect.creditedAtClosing, paymentPeriodRuleId: effect.paymentPeriodRuleId };
      row.included = current;
      row.questions = calculation && "questions" in calculation ? [...calculation.questions] : [];
      if (current) gaps.push(ruleFeeGap(rule.ruleId, rule.version));
    }
    references.push(row);
  }
  if (allowed) for (const line of combined) {
    if (line.amountCents === null || line.buyerCents === null || line.conflicts.length) continue;
    const matches = references.filter(row => row.kind === "tax" && row.componentId === line.componentId && row.monetaryGuidanceAllowed);
    if (matches.length !== 1) { gaps.push("Not on file: confirm the tax component's source binding with your title company."); continue; }
    if (!Number.isSafeInteger(line.buyerCents) || line.buyerCents < 0) { gaps.push("Not on file: invalid calculated buyer contribution."); continue; }
    const source = matches[0];
    lines.push({ id: `rule:${source.ruleId}:${source.version}:${line.componentId}`, category: categories[line.taxKind], componentId: line.componentId,
      lowCents: line.buyerCents, highCents: line.buyerCents, timing: "settlement", ruleId: source.ruleId, version: source.version, citations: structuredClone(source.citations) });
  }
  return { lines, references, gaps: unique(gaps), guidanceGaps: unique(guidanceGaps) };
}
