// Internal calculation for already-authorized server input. No user path calls this module until RLT-48 PR2.
import "server-only";
import type { CostEntry, EstimateInput } from "./model";
import type { CostCategoryKey } from "./categories";
import { ruleFeeGap, type RuleCosts, type RuleCostLine, type RuleReference } from "./rules";

type ExclusionReason = "duplicate_source_item" | "layout_alternative" | "bundled" | "ambiguous_overlap" | "replaced";
export type CostPrecedence = {
  costs: CostEntry[];
  ruleLines: RuleCostLine[];
  references: RuleReference[];
  gaps: string[];
  displayTotals: EstimateInput["displayTotals"];
  trustedCoveredCategories: { category: CostCategoryKey; costIds: string[] }[];
  excludedCosts: { cost: CostEntry; reason: ExclusionReason }[];
  replacements: { costId: string; componentIds: string[]; replacedCostIds: string[]; coveredCategories: CostCategoryKey[]; calculatedBuyerShare: { lowCents: number; highCents: number } | null; difference: { lowCents: number; highCents: number } | null; label: string }[];
};
const groupingGap = "Loan Estimate grouping: Not on file · Ask your title company";
const normalize = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
const groupingTrusted = (cost: CostEntry) => !cost.needsConfirmation && cost.timing !== "unknown" && cost.sourceRef.sourceDate !== null && (
  cost.sourceRef.kind === "loan_estimate" ? Boolean(cost.sourceRef.leSection?.trim() && cost.sourceRef.leItem?.trim()) :
    ["provider_quote", "professional_report"].includes(cost.sourceRef.kind) && ["title", "attorney"].includes(cost.sourceRef.providerRole ?? "")
);


export function resolveCostPrecedence(input: EstimateInput, ruleCosts: RuleCosts): CostPrecedence {
  const costs = structuredClone(input.costs);
  const excluded = new Map<string, ExclusionReason>();
  const gaps = [...ruleCosts.gaps];
  const sourceItems = new Map<string, CostEntry[]>();
  for (const cost of costs) {
    const source = cost.sourceRef;
    if (source.kind !== "loan_estimate" || !source.leSection || !source.leItem) continue;
    // A different document date cannot silently choose a revision of the same
    // disclosed item; the caller must select one document before reconciliation.
    const key = `${normalize(source.leSection)}:${normalize(source.leItem)}`;
    sourceItems.set(key, [...sourceItems.get(key) ?? [], cost]);
  }
  for (const sameItem of sourceItems.values()) if (sameItem.length > 1) {
    gaps.push("Duplicate Loan Estimate source item · Review the selected document");
    sameItem.forEach(cost => excluded.set(cost.id, "duplicate_source_item"));
  }
  for (const cost of costs) {
    if ((cost.covers || cost.category === "title_bundle") && !groupingTrusted(cost)) {
      excluded.set(cost.id, "ambiguous_overlap");
      gaps.push("Cost grouping needs title company or attorney confirmation");
    }
  }
  const titleCategories = new Set<CostCategoryKey>(["title_bundle", "owner_title_policy", "lender_title_policy", "title_search", "title_add_ons"]);
  const hasTitle = costs.some(cost => !excluded.has(cost.id) && titleCategories.has(cost.category));
  // An independently quoted settlement fee is not necessarily a title bundle.
  if (hasTitle || input.titleLayout !== undefined) titleCategories.add("settlement_services");
  const titleCosts = costs.filter(cost => !excluded.has(cost.id) && titleCategories.has(cost.category));
  if (titleCosts.length) {
    if (!input.titleLayout || input.titleLayout === "unknown") {
      gaps.push("Title layout: Not on file · Ask your title company");
      titleCosts.forEach(cost => excluded.set(cost.id, "ambiguous_overlap"));
    } else {
      for (const cost of titleCosts) {
        const le = cost.sourceRef.kind === "loan_estimate";
        if ((input.titleLayout === "quote" && le) || (input.titleLayout === "loan_estimate" && !le)) {
          excluded.set(cost.id, "layout_alternative");
          continue;
        }
        const section = normalize(cost.sourceRef.leSection ?? "");
        if (le && ((cost.category === "lender_title_policy" && !["b", "c"].includes(section)) || (cost.category === "owner_title_policy" && section !== "h"))) {
          excluded.set(cost.id, "ambiguous_overlap");
          gaps.push("Loan Estimate title placement needs review · Ask your title company");
        }
      }
      const coverage = input.titleCoverage;
      if (!coverage || coverage.policies === "unknown") gaps.push("Title coverage: Not on file · Ask your title company");
      if (!coverage || [coverage.search, coverage.settlement, coverage.addOns].includes("unknown")) gaps.push("Title add-ons: Not on file · Ask your title company");
      const bundles = titleCosts.filter(cost => cost.category === "title_bundle" && !excluded.has(cost.id) && !cost.needsConfirmation);
      if (bundles.length > 1) {
        gaps.push("Title layout: Not on file · Ask your title company");
        titleCosts.filter(cost => !excluded.has(cost.id)).forEach(cost => excluded.set(cost.id, "ambiguous_overlap"));
      }
      const bundle = bundles.length === 1 ? bundles[0] : undefined;
      if (bundle) {
        for (const cost of titleCosts) {
          if (cost.id === bundle.id || excluded.has(cost.id)) continue;
          let included: "yes" | "no" | "unknown" = "no";
          if (cost.category === "title_search") included = coverage?.search ?? "unknown";
          if (cost.category === "settlement_services") included = coverage?.settlement ?? "unknown";
          if (cost.category === "title_add_ons") included = coverage?.addOns ?? "unknown";
          if (cost.category === "owner_title_policy" || cost.category === "lender_title_policy") {
            included = !coverage || coverage.policies === "unknown" ? "unknown" : coverage.policies === "both" || (coverage.policies === "owner" && cost.category === "owner_title_policy") || (coverage.policies === "lender" && cost.category === "lender_title_policy") ? "yes" : "no";
          }
          if (included !== "no") excluded.set(cost.id, included === "yes" ? "bundled" : "ambiguous_overlap");
        }
      }
    }
  }
  const government = new Set<CostCategoryKey>(["transfer_taxes", "recordation_taxes", "excise_taxes", "recording_services"]);
  for (const cost of costs) {
    if (cost.sourceRef.kind === "loan_estimate" && government.has(cost.category) && normalize(cost.sourceRef.leSection ?? "") !== "e") {
      excluded.set(cost.id, "ambiguous_overlap");
      gaps.push("Loan Estimate government-charge placement needs review · Ask your title company");
    } else if (cost.sourceRef.kind === "loan_estimate" && government.has(cost.category) && !groupingTrusted(cost)) {
      excluded.set(cost.id, "ambiguous_overlap");
      gaps.push(groupingGap);
    }
  }
  const boundTaxTargets = new Map<string, RuleCostLine[]>();
  for (const cost of costs) {
    if (excluded.has(cost.id) || !government.has(cost.category) || cost.category === "recording_services" || cost.sourceRef.kind === "loan_estimate") continue;
    const selectedAggregates = cost.covers?.confirmed ? costs.filter(aggregate => !excluded.has(aggregate.id) && aggregate.sourceRef.kind === "loan_estimate" && normalize(aggregate.sourceRef.leSection ?? "") === "e" && cost.covers!.categories.includes(aggregate.category) && aggregate.covers?.confirmed) : [];
    const targets = ruleCosts.lines.filter(line =>
      (cost.covers?.confirmed && cost.covers.componentIds.includes(line.componentId)) ||
      (cost.ruleBinding?.ruleId === line.ruleId && cost.ruleBinding.version === line.version) ||
      selectedAggregates.some(aggregate => aggregate.covers!.componentIds.includes(line.componentId) || aggregate.covers!.categories.includes(line.category)));
    if (!groupingTrusted(cost) || !targets.length) {
      excluded.set(cost.id, "ambiguous_overlap");
      gaps.push("Tax amount overlaps calculated guidance · Ask your title company");
    } else boundTaxTargets.set(cost.id, targets);
  }
  for (const cost of costs) {
    const covers = cost.covers;
    if (excluded.has(cost.id) || cost.sourceRef.kind !== "loan_estimate" || cost.category === "recording_services" || !government.has(cost.category) || !covers?.confirmed || (!covers.componentIds.length && !covers.categories.length)) continue;
    if (!ruleCosts.lines.some(line => covers.componentIds.includes(line.componentId) || covers.categories.includes(line.category))) {
      excluded.set(cost.id, "ambiguous_overlap");
      gaps.push(groupingGap);
    }
  }
  const replacements = costs.filter(cost => !excluded.has(cost.id) && !cost.needsConfirmation && (
    (cost.sourceRef.kind === "loan_estimate" && normalize(cost.sourceRef.leSection ?? "") === "e" && government.has(cost.category)) ||
    (["provider_quote", "professional_report"].includes(cost.sourceRef.kind) && cost.covers && !titleCategories.has(cost.category)) || boundTaxTargets.has(cost.id)
  )).map(cost => {
    const le = cost.sourceRef.kind === "loan_estimate";
    const covers = cost.covers;
    const unspecified = !covers || (!covers.componentIds.length && !covers.categories.length);
    const boundWithoutCovers = !le && boundTaxTargets.has(cost.id) && !covers;
    const ruleTargets = !le ? boundTaxTargets.get(cost.id) ?? [] : ruleCosts.lines.filter(line => unspecified || covers!.componentIds.includes(line.componentId) || covers!.categories.includes(line.category));
    const costTargets = costs.filter(other => other.id !== cost.id && (le ?
      (unspecified ? government.has(other.category) && other.sourceRef.kind !== "loan_estimate" : covers!.categories.includes(other.category)) :
      Boolean(covers?.categories.includes(other.category))));
    return { cost, ruleTargets, costTargets, coveredCategories: covers?.confirmed ? [...covers.categories] : [], ambiguous: !boundWithoutCovers && (unspecified || !covers!.confirmed), overlap: false };
  });
  // A confirmed provider selection replaces its LE group, rather than
  // competing with it. Keep that group's underlying suppression and gaps.
  const replacedAggregates = new Set<string>();
  for (const selected of replacements) {
    if (selected.cost.sourceRef.kind !== "provider_quote" || selected.ambiguous) continue;
    for (const aggregate of replacements) {
      if (aggregate.cost.sourceRef.kind !== "loan_estimate" || !selected.costTargets.some(cost => cost.id === aggregate.cost.id)) continue;
      selected.ruleTargets = [...new Map([...selected.ruleTargets, ...aggregate.ruleTargets].map(line => [line.id, line])).values()];
      selected.costTargets = [...new Map([...selected.costTargets, ...aggregate.costTargets].filter(cost => cost.id !== selected.cost.id).map(cost => [cost.id, cost])).values()];
      selected.coveredCategories = [...new Set([...selected.coveredCategories, ...aggregate.coveredCategories])];
      selected.ambiguous ||= aggregate.ambiguous;
      replacedAggregates.add(aggregate.cost.id);
    }
  }
  const activeReplacements = replacements.filter(replacement => !replacedAggregates.has(replacement.cost.id));
  // Explicitly overlapping aggregates cannot choose each other by array order.
  for (let i = 0; i < activeReplacements.length; i++) for (let j = i + 1; j < activeReplacements.length; j++) {
    const a = activeReplacements[i], b = activeReplacements[j];
    if (a.ruleTargets.some(line => b.ruleTargets.some(other => other.id === line.id)) ||
      a.costTargets.some(cost => b.costTargets.some(other => other.id === cost.id) || cost.id === b.cost.id) ||
      b.costTargets.some(cost => cost.id === a.cost.id)) {
      a.overlap = b.overlap = true;
    }
  }
  const removedRules = new Set<string>();
  const replacementReferences: CostPrecedence["replacements"] = [];
  for (const replacement of activeReplacements) {
    const { cost, ruleTargets, costTargets, coveredCategories, ambiguous, overlap } = replacement;
    ruleTargets.forEach(line => removedRules.add(line.id));
    costTargets.forEach(other => { if (!excluded.has(other.id)) excluded.set(other.id, ambiguous || overlap ? "ambiguous_overlap" : "replaced"); });
    if (overlap) excluded.set(cost.id, "ambiguous_overlap");
    if (ambiguous || overlap) gaps.push(groupingGap);
    if (!ambiguous && !overlap) {
      let calculatedBuyerShare: { lowCents: number; highCents: number } | null = null;
      let difference: { lowCents: number; highCents: number } | null = null;
      if (ruleTargets.length) {
        const low = ruleTargets.reduce((sum, line) => sum + BigInt(line.lowCents), 0n);
        const high = ruleTargets.reduce((sum, line) => sum + BigInt(line.highCents), 0n);
        const differenceLow = BigInt(cost.lowCents) - high, differenceHigh = BigInt(cost.highCents) - low;
        const safe = (value: bigint) => value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= -BigInt(Number.MAX_SAFE_INTEGER);
        if ([low, high, differenceLow, differenceHigh].every(safe)) {
          calculatedBuyerShare = { lowCents: Number(low), highCents: Number(high) };
          difference = { lowCents: Number(differenceLow), highCents: Number(differenceHigh) };
        } else gaps.push("Calculated buyer-share comparison needs review · Ask your title company");
      }
      replacementReferences.push({ costId: cost.id, componentIds: ruleTargets.map(line => line.componentId), replacedCostIds: costTargets.map(other => other.id), coveredCategories, calculatedBuyerShare, difference, label: cost.sourceRef.kind === "loan_estimate" ? "Entered from Loan Estimate · Used instead of the calculated buyer share" : costTargets.some(other => other.sourceRef.kind === "loan_estimate") ? "Entered provider quote · Used instead of the corresponding Loan Estimate group" : "Entered provider grouping · Includes the identified service categories" });
    }
  }
  const coveredBy = new Map<CostCategoryKey, Set<string>>();
  const cover = (category: CostCategoryKey, costId: string) => {
    const ids = coveredBy.get(category) ?? new Set<string>();
    ids.add(costId); coveredBy.set(category, ids);
  };
  for (const replacement of activeReplacements) {
    if (excluded.has(replacement.cost.id) || replacement.ambiguous || replacement.overlap || !groupingTrusted(replacement.cost)) continue;
    for (const category of replacement.coveredCategories) cover(category, replacement.cost.id);
  }
  for (const cost of costs) {
    if (excluded.has(cost.id) || cost.category !== "title_bundle" || !groupingTrusted(cost) || !input.titleCoverage) continue;
    const coverage = input.titleCoverage;
    if (coverage.policies === "both" || coverage.policies === "owner") cover("owner_title_policy", cost.id);
    if (coverage.policies === "both" || coverage.policies === "lender") cover("lender_title_policy", cost.id);
    if (coverage.search === "yes") cover("title_search", cost.id);
    if (coverage.settlement === "yes") cover("settlement_services", cost.id);
    if (coverage.addOns === "yes") cover("title_add_ons", cost.id);
  }
  const resolvedFeeGaps = new Set<string>();
  for (const cost of costs) {
    if (excluded.has(cost.id) || cost.needsConfirmation || !cost.sourceRef.sourceDate || cost.timing === "unknown" || !cost.ruleBinding) continue;
    const reference = ruleCosts.references.find(reference => reference.kind === "fee" && reference.ruleId === cost.ruleBinding!.ruleId && reference.version === cost.ruleBinding!.version && reference.monetaryGuidanceAllowed && reference.included);
    if (reference) resolvedFeeGaps.add(ruleFeeGap(reference.ruleId, reference.version));
  }
  return {
    costs: costs.filter(cost => !excluded.has(cost.id)),
    ruleLines: structuredClone(ruleCosts.lines).filter(line => !removedRules.has(line.id)),
    references: structuredClone(ruleCosts.references),
    gaps: [...new Set(gaps)].filter(gap => !resolvedFeeGaps.has(gap)),
    displayTotals: structuredClone(input.displayTotals),
    trustedCoveredCategories: [...coveredBy].map(([category, ids]) => ({ category, costIds: [...ids] })),
    excludedCosts: costs.filter(cost => excluded.has(cost.id)).map(cost => ({ cost, reason: excluded.get(cost.id)! })),
    replacements: replacementReferences,
  };
}
