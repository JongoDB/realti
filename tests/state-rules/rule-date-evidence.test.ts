import {describe,it,expect} from "vitest";
import {publicPack} from "./storage-fixtures";
describe("docs/specs/state-rules.md: dates require public evidence before independent check",()=>{
 it("rejects a model-invented effective date absent from source text",async()=>{
  const {validateRuleDateEvidence}=await import("../../lib/state-rules/review-evidence");
  expect(validateRuleDateEvidence({...publicPack().rules[0],effectiveFrom:"2027-07-01"},["Forms are reviewed by your agent."])).toBe(false);
 });
 it("accepts an exact ISO date or explicit English date, and unknown dates remain null",async()=>{
  const {validateRuleDateEvidence}=await import("../../lib/state-rules/review-evidence");const rule=publicPack().rules[0];
  expect(validateRuleDateEvidence({...rule,effectiveFrom:"2027-07-01"},["Effective July 1, 2027."])).toBe(true);
  expect(validateRuleDateEvidence({...rule,effectiveTo:"2027-07-01"},["The interval ends 2027-07-01."])).toBe(true);
  expect(validateRuleDateEvidence(rule,["Unknown"])).toBe(true);
 });
});
