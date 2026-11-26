import { describe, expect, it } from "vitest";
import { hashText, ruleSchema } from "../../lib/state-rules/model";
import { retargetRuleEvidence } from "../../lib/state-rules/source-retarget";
import { validateRuleDateEvidence } from "../../lib/state-rules/review-evidence";
import { computedFixture } from "./computed-commencement-fixtures";

describe("docs/specs/state-rules.md: computed evidence follows ordinary citation retargets", () => {
  it.each(["synthetic-enactment", "synthetic-counting"])("retargets the exact %s pins after a harmless source change", sourceId => {
    const fixture = computedFixture();
    // Persisted JSON has independent citation objects, not shared JS aliases.
    const rule = ruleSchema.parse(JSON.parse(JSON.stringify(fixture.rule)));
    const original = sourceId === "synthetic-enactment" ? fixture.texts[0] : fixture.texts[1];
    const text = `${original}\n\nAdditional unrelated context.`;
    const result = retargetRuleEvidence({ rule, context: { schemaVersion: 1, state: "PA", facts: [], calendars: [], countyTimeZones: [] },
      sourceId, newHash: hashText(text), text, pageMap: [] });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected unchanged unique quotes to retarget");
    expect(ruleSchema.safeParse(result.candidate).success).toBe(true);
    expect(validateRuleDateEvidence(result.candidate, sourceId === "synthetic-enactment" ? [text, fixture.texts[1]] : [fixture.texts[0], text])).toBe(true);
    expect(result.candidate.effectiveFrom).toBe("2024-12-01");
    expect(rule.computedCommencement).toEqual(fixture.rule.computedCommencement);
  });
});
