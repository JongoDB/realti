import { describe, expect, it } from "vitest";
import { createRuleEngine, type RuleCheck } from "@/lib/state-rules/evaluate";
import { ruleContentHash, statePackSchema } from "@/lib/state-rules/model";
import { confirmed, paPack, period, rule } from "../fixtures/state-packs/builders";

const facts = { "home.state": confirmed("PA", "census"), "events.contractEffective": confirmed({ on: "2026-11-02", at: null, zone: null }) };
function setup() {
  const raw = paPack();
  raw.rules = [rule("PA.period", period(), { version: 1 }), rule("PA.period", period("events.contractEffective", 10), { version: 2 })];
  const pack = statePackSchema.parse(raw);
  const checks: RuleCheck[] = pack.rules.map(row => ({ ruleId: row.ruleId, version: row.version, contentHash: ruleContentHash(row), result: "pass" }));
  return { pack, checks };
}
describe("docs/specs/plan.md — exact pinned period evaluation", () => {
  it("calculates the usable old pin without substituting an available successor", () => {
    const { pack, checks } = setup();
    const engine = createRuleEngine(pack, checks);
    expect(engine.evaluateRules(facts, "2026-11-12").proposals[0].rule.version).toBe(2);
    expect(engine.evaluatePinnedPeriod({ ruleId: "PA.period", version: 1 }, facts, "2026-11-12"))
      .toMatchObject({ ok: true, rule: { version: 1 }, calculation: { on: "2026-11-07" } });
  });
  it.each(["needs-re-check", "retired", "unchecked", "expired", "future", "condition"])("refuses %s exact evidence", cause => {
    const { pack, checks } = setup();
    if (cause === "needs-re-check" || cause === "retired") pack.rules[0].status = cause;
    if (cause === "expired") pack.rules[0].effectiveTo = "2026-11-12";
    if (cause === "future") pack.rules[0].effectiveFrom = "2027-01-01";
    if (cause === "condition") pack.rules[0].appliesWhen = { eq: ["home.hoa", true] };
    checks[0].contentHash = ruleContentHash(pack.rules[0]);
    expect(createRuleEngine(pack, cause === "unchecked" ? [] : checks).evaluatePinnedPeriod({ ruleId: "PA.period", version: 1 }, facts, "2026-11-12"))
      .toMatchObject({ ok: false, code: "ineligible" });
  });
  it("accumulates earlier declarations and exact calendars, and preserves unresolved calculations", () => {
    const { pack, checks } = setup();
    pack.calendars = [{ calendarId: "calendar", version: 1, weekendDays: [0, 6], holidays: [], coverageStart: "2026-01-01", coverageEnd: "2026-12-31", citations: pack.rules[0].citations }];
    pack.rules[0].effect = { ...period(), count: "business", calendarId: "calendar", calendarVersion: 1 };
    const later = { ...pack, release: 2, facts: [], calendars: [], rules: [pack.rules[1]] };
    checks[0].contentHash = ruleContentHash(pack.rules[0]);
    const engine = createRuleEngine([pack, later], checks);
    expect(engine.evaluatePinnedPeriod({ ruleId: "PA.period", version: 1 }, facts, "2026-11-12"))
      .toMatchObject({ ok: true, calculation: { on: "2026-11-09" } });
    expect(engine.evaluatePinnedPeriod({ ruleId: "PA.period", version: 1 }, { "home.state": facts["home.state"] }, "2026-11-12"))
      .toMatchObject({ ok: true, calculation: { on: null, missing: ["events.contractEffective"] } });
  });
});
