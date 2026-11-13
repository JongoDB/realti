import { describe, expect, it } from "vitest";
import { proposePlan, stepTitle } from "@/lib/plans/proposals";
import { emptyIntake } from "@/lib/plans/model";
import { ruleContentHash, statePackSchema } from "@/lib/state-rules/model";
import { addressKey, emptyFacts, newLookup } from "@/lib/jurisdictions/model";
import type { homes } from "@/lib/db/schema";
import { publicPack } from "../state-rules/storage-fixtures";
import { basePack, confirmed, rule } from "../fixtures/state-packs/builders";


const now = new Date("2026-11-12T01:00:00Z");
const envelope = (value: unknown) => ({ ...confirmed(value), recordedByUserId: "household-member" });
function purchase(financing?: string) {
  const intake = emptyIntake();
  if (financing) intake.household["household.financing"] = envelope(financing);
  return { ...(financing ? { financing_type: financing as "cash" | "conventional" } : {}), intake };
}
const national = (financing?: string) => proposePlan({ facts: purchase(financing), home: null, packs: [], checks: [], privateUse: false, now });

describe("docs/specs/plan.md — pure generation proposals", () => {
  it("national work has sources, fixed verification and stable order; unknown financing asks rather than assumes", () => {
    const unknown = national();
    expect(unknown.candidates.filter(row => row.originKind === "national").map(row => row.semanticKey)).toEqual(["buyer_agreement", "cash_to_close", "assistance", "title_contact"]);
    expect(unknown.candidates).toContainEqual(expect.objectContaining({ originKind: "gap", generatedFields: expect.objectContaining({ askRole: "lender", title: "Not on file: confirm financing type with your lender.", ownerRole: "buyer", domain: "general" }) }));
    expect(national("cash").candidates.some(row => row.semanticKey === "preapproval")).toBe(false);
    const loan = national("conventional").candidates.filter(row => row.originKind === "national");
    expect(loan.map(row => row.semanticKey)).toEqual(["buyer_agreement", "preapproval", "cash_to_close", "assistance", "title_contact"]);
    expect(loan[1].generatedFields).toMatchObject({ ownerRole: "lender", domain: "financing" });
    for (const row of loan) {
      expect(row.generatedFields).toMatchObject({ templateVerifiedOn: "2026-11-12", source: { kind: "manual", url: expect.stringMatching(/^https:/), quote: expect.any(String) } });
      expect(row.generatedFields).not.toHaveProperty("dateProposal");
    }
    expect(unknown.later).toContainEqual({ title: "Check homestead filing after closing", phase: "post_close", reason: "Filing rule and date: Not on file · Ask your tax collector or title company" });
    expect(unknown.candidates.filter(row => row.phase === "pre_offer").some(row => row.generatedFields.title.includes("attorney review"))).toBe(false);
  });
  it("title truncation counts Unicode characters and retains a complete full-text gap", () => {
    expect(stepTitle("😀".repeat(200))).toBe("😀".repeat(200));
    expect(stepTitle("😀".repeat(201))).toBe("😀".repeat(199) + "…");
  });
  it("fixtures never become guidance, even with passing checks and private use", () => {
    const pack = statePackSchema.parse(basePack());
    pack.rules = [statePackSchema.shape.rules.element.parse(rule("PA.test", { kind: "task", label: "Never from a fixture", requiredDocumentCode: null }))];
    const result = proposePlan({ facts: {}, home: null, packs: [pack], checks: [{ ruleId: pack.rules[0].ruleId, version: 1, contentHash: ruleContentHash(pack.rules[0]), result: "pass" }], privateUse: true, now });
    expect(result.candidates.filter(row => row.originKind === "rule")).toEqual([]);
  });
});

function resolvedHome() {
  const home = { ...emptyFacts, id: "00000000-0000-4000-8000-000000000001", addressLine: "1 Main St", city: "Philadelphia", state: "PA", zip: "19107", jurisdictionState: "PA", countyFips: "42101",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() } } as typeof homes.$inferSelect;
  home.jurisdictionAddressKey = addressKey(home);
  return home;
}
describe("docs/specs/plan.md — RULES generation boundary", () => {
  function input() {
    const raw = basePack(); raw.fixtureOnly = false;
    raw.rules = [rule("PA.work", { kind: "task", label: "Check the public rule", requiredDocumentCode: null }, { phase: "pre_offer", askRole: "attorney", topic: "disclosure" })];
    const publicEvidence = publicPack();
    const pack = statePackSchema.parse({ ...raw, sources: publicEvidence.sources, rules: raw.rules.map(rule => ({ ...rule, citations: publicEvidence.rules[0].citations })) });
    return { home: resolvedHome(), facts: purchase("cash"), packs: [pack], checks: [{ ruleId: "PA.work", version: 1, contentHash: ruleContentHash(pack.rules[0]), result: "pass" as const }], privateUse: true, now };
  }
  it("only checked, nonfixture guidance with RULES permission becomes pinned work", () => {
    const value = input();
    const generated = proposePlan(value);
    const task = generated.candidates.find(row => row.originKind === "rule")!;
    expect(task).toMatchObject({ semanticKey: "PA.work", originVersion: "1", phase: "pre_offer", generatedFields: { title: "Check the public rule", ownerRole: "attorney", domain: "title", source: { kind: "state_rule", ruleId: "PA.work", ruleVersion: "1" } } });
    expect(proposePlan({ ...value, checks: [] }).candidates.filter(row => row.originKind === "rule")).toEqual([]);
    expect(proposePlan({ ...value, privateUse: false }).candidates.filter(row => row.originKind === "rule")).toEqual([]);
    value.packs[0].rules[0].status = "needs-re-check";
    expect(proposePlan(value).candidates.filter(row => row.originKind === "rule")).toEqual([]);
  });
  it("a gap uses the selected rule phase rather than a future version’s phase", () => {
    const value = input();
    value.packs[0].rules.push({ ...value.packs[0].rules[0], version: 2, effectiveFrom: "2030-01-01", phase: "closing" });
    const proposal = proposePlan({ ...value, checks: [] });
    expect(proposal.candidates.find(row => row.generatedFields.fullText.includes("PA.work selected version 1"))).toMatchObject({ phase: "pre_offer" });
  });
  it("unknown national financing stays pre-offer even when a later rule asks the same question", () => {
    const value = input();
    value.facts = purchase();
    value.packs[0].rules[0].phase = "under_contract";
    value.packs[0].rules[0].appliesWhen = { eq: ["household.financing", "conventional"] };
    const result = proposePlan({ ...value, checks: [] });
    expect(result.candidates.filter(row => row.generatedFields.fullText === "Not on file: confirm financing type with your lender.")).toEqual([expect.objectContaining({ phase: "pre_offer" })]);
  });
  it("coverage gap hashes change when same-address Census evidence changes", () => {
    const value = input();
    const original = proposePlan(value).candidates.find(row => row.generatedFields.fullText === "Local rule not on file: ask your title company.")!;
    value.home.countyFips = "42091";
    const changed = proposePlan(value).candidates.find(row => row.semanticKey === original.semanticKey)!;
    expect(changed.inputHash).not.toBe(original.inputHash);
    expect(changed.semanticKey).toBe(original.semanticKey);
  });
  it("historical rule gaps retain declarations and hash their still-relevant answers", () => {
    const value = input();
    value.packs[0].facts.push({ key: "terms.historical", type: "boolean", label: "Historical input", askRole: "attorney" });
    value.packs[0].rules[0].appliesWhen = { any: [{ eq: ["terms.historical", true] }, { eq: ["household.primaryResidence", true] }] };
    value.packs.push({ ...value.packs[0], release: 2, facts: [], rules: [] });
    const original = proposePlan({ ...value, checks: [] }).candidates.find(row => row.generatedFields.fullText === "Not on file: confirm primary residence with your lender.")!;
    expect(original.generatedFields.inputReferences).toContain("terms.historical");
    value.facts.intake.homes[value.home.id] = { [addressKey(value.home)]: { "terms.historical": envelope(false) } };
    const changed = proposePlan({ ...value, checks: [] }).candidates.find(row => row.semanticKey === original.semanticKey)!;
    expect(changed.inputHash).not.toBe(original.inputHash);
  });
  it("selection uses the property-local server date, never an intake event or move target", () => {
    const value = input();
    value.packs[0].countyTimeZones = [{ countyFips: "42101", zones: ["America/New_York"], citations: value.packs[0].rules[0].citations }];
    value.facts.intake.targetMoveOn = "2030-01-01";
    const proposal = proposePlan(value);
    expect(proposal).toMatchObject({ asOf: "2026-11-11", asOfZone: "America/New_York" });
  });
  it("input hashes exclude member identities and irrelevant answers, while immutable source pins survive", () => {
    const value = input();
    const original = proposePlan(value).candidates.find(row => row.originKind === "rule")!;
    value.facts.intake.household["household.homeToSell"] = { ...envelope(true), recordedByUserId: "another-member" };
    const changed = proposePlan(value).candidates.find(row => row.originKind === "rule")!;
    expect(changed.inputHash).toBe(original.inputHash);
    expect(changed.generatedFields.source).toEqual(original.generatedFields.source);
    expect(JSON.stringify(changed)).not.toMatch(/another-member|household-member/);
  });
});
