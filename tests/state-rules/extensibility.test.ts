import { describe, expect, it } from "vitest";
import { paPack, confirmed } from "../fixtures/state-packs/builders";

describe("docs/specs/state-rules.md", () => {
  it("state-rules.md: new declared period facts work without state code", async () => {
    const { statePackSchema } = await import("@/lib/state-rules/model");
    const { calculatePeriod, toCoreFields } = await import("@/lib/state-rules/periods");
    const pack = statePackSchema.parse(paPack());
    for (const name of ["inspection", "mortgageCommitment", "appraisal"]) {
      const rule = pack.rules.find((rule) => rule.ruleId === `PA.${name}`)!;
      if (rule.effect.kind !== "period") throw new Error("Expected period fixture");
      const facts = {
        "events.contractEffective": confirmed({ on: "2026-11-02", at: null, zone: null }),
        [`terms.${name}Days`]: confirmed(7),
      };
      const result = calculatePeriod(pack, rule.effect, facts);
      expect(result.on).toBe("2026-11-09");
      expect(toCoreFields(pack, rule.effect, facts)).toMatchObject({
        due_on: "2026-11-09", period_days: 7, counts_from_key: "contract_effective",
        counts_from_on: "2026-11-02", day_basis: "calendar",
      });
    }
  });
});
