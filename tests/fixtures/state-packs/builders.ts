// FIXTURE ONLY: never use these packs as guidance or import them into a database.
import { createHash } from "node:crypto";

export function confirmed<T>(value: T, provenance: "household_confirmed" | "document_confirmed" | "professional_confirmed" | "census" = "household_confirmed") {
  return { value, provenance, asOf: "2026-11-12T12:00:00Z" };
}
export const fixtureText = "Synthetic test-only evidence. Confirm the period and local costs with your professional.";
export const citation = { sourceId: "synthetic", snapshotHash: createHash("sha256").update(fixtureText).digest("hex"), locator: { section: "fixture", page: null }, quote: fixtureText };
export function period(anchor = "events.contractEffective", days: number | { fact: string } = 5) {
  return { kind: "period" as const, anchor, anchorChoice: null, offset: { days, direction: "after" as const }, count: "calendar" as const, includeAnchor: false, calendarId: null, calendarVersion: null, roll: "none" as const, cutoff: null, zone: "property" as const };
}
export function rule(ruleId: string, effect: unknown, changes: Record<string, unknown> = {}) {
  return { ruleId, version: 1, statement: "Confirm the proposed step with your professional.", reason: "Synthetic calculation fixture only.", appliesWhen: { all: [] }, scope: { state: ruleId.slice(0, 2) }, citations: [structuredClone(citation)], effectiveFrom: "2020-01-01", effectiveTo: null, effectiveDateBasis: "Synthetic fixture boundary, not law.", effectiveAt: "as_of", lastVerifiedAt: null, status: "AI-drafted", reviewer: null, authorityKind: "explanation", topic: "periods", phase: "under_contract", askRole: "agent", effect, replacesRuleIds: [], ...changes };
}
export function basePack(state = "PA") {
  return { schemaVersion: 1, state, release: 1, fixtureOnly: true, facts: [] as Record<string, unknown>[], rules: [] as ReturnType<typeof rule>[], sources: [{ sourceId: "synthetic", url: "https://example.invalid/fixture-only", publisher: "Fixture author", rights: "permitted_public", permissionNotes: "Original synthetic test text; no legal authority.", synthetic: true, snapshots: [{ text: fixtureText, hash: citation.snapshotHash, retrievedAt: "2026-11-12T12:00:00Z", pages: [] as number[] }] }], calendars: [] as Record<string, unknown>[], countyTimeZones: [] as Record<string, unknown>[], coverage: { topics: [] as Record<string, unknown>[], taxes: [] as Record<string, unknown>[] }, readiness: ["rules", "local_costs", "assistance", "enrichment", "mls", "comps", "legal", "buyer_agreement"].map(key => ({ key, status: "pending", reason: "Fixture only; readiness closed.", source: null, reviewer: null, reviewedAt: null })) };
}
export function paPack() {
  const pack = basePack();
  pack.facts.push({ key: "events.contractEffective", type: "event", label: "Contract effective date", countsFromKey: "contract_effective", askRole: "agent" });
  for (const name of ["inspection", "mortgageCommitment", "appraisal"]) {
    pack.facts.push({ key: `terms.${name}Days`, type: "integer", label: `${name} days`, min: 0, max: 3660, askRole: "agent" });
    pack.rules.push(rule(`PA.${name}`, period("events.contractEffective", { fact: `terms.${name}Days` })));
  }
  return pack;
}
export function tax(componentId = "PA.state.transfer", changes: Record<string, unknown> = {}) {
  return { kind: "tax", componentId, taxKind: "transfer", scope: { state: componentId.slice(0, 2) }, basis: { fact: "money.consideration" }, effectiveDateEvent: "events.closing", formula: { kind: "rate", numerator: 1, denominator: 100 }, roundCents: "half_up", liability: null, customarySplit: { buyerNumerator: 1, sellerNumerator: 1, denominator: 2, remainderTo: "seller" }, negotiatedBuyerBpsFact: null, exemptions: [] as Record<string, unknown>[], combination: { groupId: `${componentId.slice(0, 2)}.transfer`, mode: "add", replacesComponentIds: [] as string[] }, ...changes };
}
export function taxPack(state = "PA") {
  const p = basePack(state);
  p.facts.push({ key: "money.consideration", type: "money", label: "Confirmed consideration", min: 0, max: Number.MAX_SAFE_INTEGER, askRole: "title" }, { key: "events.closing", type: "event", label: "Closing date", countsFromKey: "closing", askRole: "title" }, { key: "terms.stateBuyerBps", type: "integer", label: "State transfer buyer agreement share", min: 0, max: 10000, askRole: "title" }, { key: "taxAttestations.firstTime", type: "enum", values: ["eligible", "ineligible", "unknown"], label: "Professionally confirmed first-time exemption", askRole: "title" });
  const stateTax = tax(`${state}.state.transfer`, { negotiatedBuyerBpsFact: "terms.stateBuyerBps", exemptions: [{ exemptionId: "firstTime", citations: [citation], appliesWhen: { eq: ["household.firstTimeBuyer", true] }, adjustment: { kind: "waive" }, liabilityOverride: null }] });
  p.rules.push(rule(`${state}.state.tax`, stateTax, { effectiveAt: { eventKey: "events.closing" }, topic: "taxes", askRole: "title", scope: { state } }));
  return p;
}
export function mdPack() {
  const p = taxPack("MD");
  p.facts = p.facts.filter(f => f.key !== "taxAttestations.firstTime");
  p.facts.push({ key: "terms.disclosureStatuteApplies", type: "boolean", label: "Disclosure statute applies", askRole: "attorney" }, { key: "terms.windowStillRelevant", type: "boolean", label: "Review window remains relevant", askRole: "attorney" }, { key: "terms.improvedResidential", type: "boolean", label: "Improved residential property", askRole: "title" }, { key: "events.contractEffective", type: "event", label: "Contract effective date", countsFromKey: "contract_effective", askRole: "agent" }, { key: "events.disclosureReceived", type: "event", label: "Disclosure receipt", countsFromKey: "disclosure_received", askRole: "attorney" }, { key: "taxAttestations.mdFirstTimeBuyer", type: "enum", values: ["eligible", "ineligible", "unknown"], label: "Maryland first-time buyer statutory eligibility and occupancy", askRole: "title" });
  p.rules[0] = rule("MD.state.tax", tax("MD.state.transfer", { formula: { kind: "rate", numerator: 1, denominator: 200 }, exemptions: [{ exemptionId: "mdFirstTimeBuyer", citations: [citation], appliesWhen: { all: [{ eq: ["terms.improvedResidential", true] }, { eq: ["household.primaryResidence", true] }, { eq: ["taxAttestations.mdFirstTimeBuyer", "eligible"] }] }, adjustment: { kind: "reduceRate", numerator: 1, denominator: 400 }, liabilityOverride: { split: { buyerNumerator: 0, sellerNumerator: 1, denominator: 1, remainderTo: "seller" }, overridableByAgreement: false, citationIndex: 0 } }] }), { effectiveAt: { eventKey: "events.closing" }, topic: "taxes", askRole: "title", effectiveFrom: null, effectiveDateBasis: "Unknown source effective date; descriptor fixture only." });
  p.rules.push(rule("MD.disclosure.review", period("events.disclosureReceived", 5), { appliesWhen: { all: [{ eq: ["home.state", "MD"] }, { eq: ["terms.disclosureStatuteApplies", true] }, { eq: ["terms.windowStillRelevant", true] }, { after: ["events.disclosureReceived", "events.contractEffective"] }] }, effectiveAt: { eventKey: "events.contractEffective" }, effectiveFrom: null, effectiveDateBasis: "Unknown source effective date; descriptor fixture only.", askRole: "attorney", topic: "disclosure", statement: "Ask your attorney to verify the review window after the late disclosure." }));
  return p;
}
