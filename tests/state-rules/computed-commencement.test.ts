import { describe, expect, it } from "vitest";
import pa1 from "../../data/state-packs/PA/1.json";
import pa3 from "../../data/state-packs/PA/3.json";
import { validateRuleDateEvidence } from "../../lib/state-rules/review-evidence";
import { hashText, statePackSchema } from "../../lib/state-rules/model";
import { computedFixture } from "./computed-commencement-fixtures";

function scenario(approvalQuote: string, days: number, effectiveFrom: string, delayQuote = `This act shall take effect in ${days} days.`) {
  const fixture = computedFixture();
  const enactment = `${approvalQuote}\n\n${delayQuote}`;
  const approval = { ...fixture.approval, quote: approvalQuote, snapshotHash: hashText(enactment) };
  const delay = { ...fixture.delay, quote: delayQuote, snapshotHash: hashText(enactment) };
  return { rule: { ...fixture.rule, effectiveFrom, citations: [approval, delay, fixture.authority],
    computedCommencement: { ...fixture.rule.computedCommencement, approval, delay, days } }, texts: [enactment, fixture.authority.quote] };
}

describe("docs/specs/state-rules.md: explicit computed commencement", () => {
  it("a computed effective date passes the date check only when both quotes are present and the arithmetic matches", () => {
    const { rule, texts, authority } = computedFixture();
    // No supplied source contains the literal effectiveFrom date.
    expect(texts.some(text => text.includes("2024-12-01"))).toBe(false);
    expect(validateRuleDateEvidence(rule, texts)).toBe(true);
    expect(validateRuleDateEvidence(rule, [rule.computedCommencement.delay.quote, authority.quote])).toBe(false);
    expect(validateRuleDateEvidence(rule, [rule.computedCommencement.approval.quote, authority.quote])).toBe(false);
    expect(validateRuleDateEvidence({ ...rule, effectiveFrom: "2024-11-30" }, texts)).toBe(false);
  });
  it.each([
    ["October 2, 2024", 60, "2024-12-01"],
    ["the 2nd day of October, A.D. 2024", 60, "2024-12-01"],
    ["2024-10-02", 60, "2024-12-01"],
    ["January 31, 2024", 29, "2024-02-29"],
    ["February 28, 2024", 1, "2024-02-29"],
    ["February 28, 2023", 1, "2023-03-01"],
    ["December 31, 2024", 1, "2025-01-01"],
    ["February 29, 2024", 1, "2024-03-01"],
  ] as const)("checks %s plus %i calendar days as %s without clock or zone input", (approval, days, expected) => {
    const { rule, texts } = scenario(approval, days, expected);
    expect(validateRuleDateEvidence(rule, texts)).toBe(true);
  });

  it.each([
    ["February 30, 2024", "This act shall take effect in 60 days."],
    ["October 2th, 2024", "This act shall take effect in 60 days."],
    ["October 2, 2024 and October 3, 2024", "This act shall take effect in 60 days."],
    ["October 2, 2024", "This act shall take effect in 59 days."],
    ["October 2, 2024", "This act shall take effect in sixty days."],
    ["October 2, 2024", "This act shall take effect in 60 business days."],
    ["October 2, 2024", "This act shall take effect in 60 days unless otherwise provided."],
    ["October 2, 2024", "This act shall take effect in 6.0 days."],
  ])("rejects unsupported or conflicting quoted dates/clauses: %s / %s", (approval, delay) => {
    const { rule, texts } = scenario(approval, 60, "2024-12-01", delay);
    expect(validateRuleDateEvidence(rule, texts)).toBe(false);
  });

  it("requires the counting-authority quote and exact ordinary citation bindings", () => {
    const { rule, texts } = computedFixture();
    expect(validateRuleDateEvidence(rule, [texts[0]])).toBe(false);
    expect(validateRuleDateEvidence({ ...rule, citations: rule.citations.slice(0, 2) }, texts)).toBe(false);
    const wrongPin = { ...rule.computedCommencement.approval, snapshotHash: "0".repeat(64) };
    expect(validateRuleDateEvidence({ ...rule, computedCommencement: { ...rule.computedCommencement, approval: wrongPin } }, texts)).toBe(false);
    expect(validateRuleDateEvidence({ ...rule, computedCommencement: { ...rule.computedCommencement,
      countingRule: { ...rule.computedCommencement.countingRule, state: "NY" } } }, texts)).toBe(false);
  });

  it("does not fall back to a literal start when explicit computed metadata disagrees", () => {
    const { rule, texts } = computedFixture();
    expect(validateRuleDateEvidence({ ...rule, effectiveFrom: "2024-12-02" }, [...texts, "Effective December 2, 2024."])).toBe(false);
    expect(validateRuleDateEvidence({ ...rule, effectiveTo: "2025-01-01" }, texts)).toBe(false);
    expect(validateRuleDateEvidence({ ...rule, effectiveTo: "2025-01-01" }, [...texts, "Ends January 1, 2025."])).toBe(true);
  });
  it("does not infer metadata for the existing PA versions from their prose", () => {
    for (const raw of [pa1, pa3]) {
      const pack = statePackSchema.parse(raw);
      const rule = pack.rules.find(item => item.ruleId === "PA.uo.context")!;
      expect(rule.computedCommencement).toBeUndefined();
      const texts = rule.citations.map(citation => pack.sources.find(source => source.sourceId === citation.sourceId)!
        .snapshots.find(snapshot => snapshot.hash === citation.snapshotHash)!.text);
      expect(validateRuleDateEvidence(rule, texts)).toBe(false);
    }
  });

  it("verifies retained v2 approval/delay pins only in an explicitly synthetic authority fixture copy", () => {
    const original = statePackSchema.parse(pa3);
    const current = original.rules.find(rule => rule.ruleId === "PA.uo.context")!;
    const synthetic = computedFixture();
    const approval = current.citations.find(citation => citation.quote === "The 2nd day of October, A.D. 2024.")!;
    const delay = current.citations.find(citation => citation.quote === "This act shall take effect in 60 days." && citation.sourceId.endsWith("2024"))!;
    expect(approval.snapshotHash).toBe(delay.snapshotHash);
    const fixture = statePackSchema.parse({ ...original, fixtureOnly: true,
      sources: [...original.sources, synthetic.pack.sources[1]],
      rules: original.rules.map(rule => rule.ruleId !== current.ruleId ? rule : { ...rule,
        citations: [...rule.citations, synthetic.authority], computedCommencement: {
          approval, delay, days: 60, countingRule: { state: "PA", authority: synthetic.authority, mode: "calendar_exclude_first_include_last" } } }) });
    const candidate = fixture.rules.find(rule => rule.ruleId === current.ruleId)!;
    const texts = candidate.citations.map(citation => fixture.sources.find(source => source.sourceId === citation.sourceId)!
      .snapshots.find(snapshot => snapshot.hash === citation.snapshotHash)!.text);
    expect(fixture.fixtureOnly).toBe(true);
    expect(fixture.sources.find(source => source.sourceId === synthetic.authority.sourceId)?.synthetic).toBe(true);
    expect(validateRuleDateEvidence(candidate, texts)).toBe(true);
    expect(current.computedCommencement).toBeUndefined();
  });

});
