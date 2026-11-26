import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashText, statePackSchema, type Facts, type StatePack, type Tax } from "../../lib/state-rules/model";
import { calculateTax } from "../../lib/state-rules/taxes";

const directory = new URL("../../data/state-packs/PA/", import.meta.url);
const at = new Date("2026-11-26T12:00:00Z");
const load = (release: number) => statePackSchema.parse(JSON.parse(readFileSync(new URL(`${release}.json`, directory), "utf8")));
const evidence = () => JSON.parse(readFileSync(new URL("2.evidence.json", directory), "utf8"));
function tax(pack: StatePack, id: string): Tax {
  const row = pack.rules.find(rule => rule.ruleId === id);
  if (row?.effect.kind !== "tax") throw new Error(`Missing tax component: ${id}`);
  return row.effect;
}
function facts(attestation?: "eligible" | "ineligible" | "unknown"): Facts {
  const raw: Record<string, unknown> = { "home.state": "PA", "home.countyFips": "42101", "home.countySubdivisionGeoid": "4210160000",
    "home.schoolDistrictGeoid": "4218990", "terms.stage": "closing", "household.firstTimeBuyer": true,
    "money.stateTransferTaxable": 40_000_000, "money.localTransferTaxable": 40_000_000,
    "events.closingPlanned": { on: "2026-12-15", at: null, zone: null } };
  const values: Facts = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, { value, provenance: "household_confirmed", asOf: at.toISOString() }]));
  if (attestation) values["taxAttestations.paStateFamilyTransfer"] = { value: attestation, provenance: "professional_confirmed", asOf: at.toISOString() };
  return values;
}

describe("docs/specs/state-pa.md — RLT-42 transfer release with evidenced rates and explicit local gaps", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at); vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No live evidence or providers")); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("the real transfer release strictly loads state version 2 without changing release-1 rule content", () => {
    const before = load(1), pack = load(2);
    expect(pack).toMatchObject({ schemaVersion: 1, state: "PA", release: 2, fixtureOnly: false });
    expect(statePackSchema.safeParse({ ...pack, invented: true }).success).toBe(false);
    expect(pack.rules.find(rule => rule.ruleId === "PA.tax.transfer")).toMatchObject({ version: 2, effectiveFrom: "2014-01-01", effectiveAt: { eventKey: "events.closingPlanned" } });
    for (const rule of before.rules.filter(rule => rule.ruleId !== "PA.tax.transfer")) expect(pack.rules.find(next => next.ruleId === rule.ruleId)).toEqual(rule);
    expect(tax(before, "PA.tax.transfer").exemptions).toEqual([]);
    expect(before.facts.some(row => row.key === "taxAttestations.paStateFamilyTransfer")).toBe(false);
  });

  it("requires title-confirmed family eligibility and preserves the current step-family and one-year criteria", () => {
    const pack = load(2), effect = tax(pack, "PA.tax.transfer");
    expect(pack.facts.find(row => row.key === "taxAttestations.paStateFamilyTransfer"))
      .toMatchObject({ type: "enum", values: ["eligible", "ineligible", "unknown"], askRole: "title" });
    expect(effect.exemptions).toHaveLength(1);
    const exemption = effect.exemptions[0];
    expect(exemption).toMatchObject({ exemptionId: "paStateFamilyTransfer", adjustment: { kind: "waive" }, liabilityOverride: null });
    const quoted = exemption.citations.map(citation => citation.quote).join(" ");
    expect(quoted).toContain("stepparent and a stepchild or the spouse of the stepchild");
    expect(quoted).toContain("grandparent and grandchild or the spouse of such grandchild");
    expect(quoted).toContain("subsequent transfer by the grantee within one year");
    expect(calculateTax(pack, effect, facts("eligible"))).toMatchObject({ ordinaryCents: 400_000, amountCents: 0, appliedExemption: "paStateFamilyTransfer" });
    const unconfirmed = facts("eligible"); unconfirmed["taxAttestations.paStateFamilyTransfer"] = { value: "eligible", provenance: "household_confirmed", asOf: at.toISOString() };
    const rejected = calculateTax(pack, effect, unconfirmed);
    expect(rejected).toMatchObject({ amountCents: null, appliedExemption: null });
    expect(rejected.gaps.length).toBeGreaterThan(0);
    expect(calculateTax(pack, effect, facts("ineligible"))).toMatchObject({ amountCents: 400_000, appliedExemption: null });
  });

  it("does not infer a first-time waiver or let a state waiver establish any unsupported local levy or exemption", () => {
    const pack = load(2), state = tax(pack, "PA.tax.transfer");
    expect(calculateTax(pack, state, facts())).toMatchObject({ amountCents: 400_000, appliedExemption: null });
    const unknown = calculateTax(pack, state, facts("unknown"));
    expect(unknown).toMatchObject({ amountCents: 400_000, appliedExemption: null });
    expect(unknown.questions.join(" ")).toMatch(/title company/i);
    expect(calculateTax(pack, state, facts("eligible"))).toMatchObject({ amountCents: 0 });
    expect(pack.rules.find(rule => rule.ruleId === "PA.municipality.4210160000.transfer")).toBeUndefined();
    expect(pack.rules.find(rule => rule.ruleId === "PA.municipality.4210160000.transfer-review"))
      .toMatchObject({ authorityKind: "explanation", effectiveFrom: null, effect: { kind: "task" } });
    expect(pack.coverage.taxes.some(row => row.scope.countySubdivisionGeoid === "4210160000")).toBe(false);
    // Explicitly synthetic local component: this is not Philadelphia evidence or an operative release row.
    const local: Tax = { ...state, componentId: "fixture.synthetic-local", scope: { state: "PA", countySubdivisionGeoid: "4210160000" },
      basis: { fact: "money.localTransferTaxable" }, formula: { kind: "rate", numerator: 1, denominator: 100 },
      negotiatedBuyerBpsFact: "terms.municipalTransferBuyerBps", exemptions: [] };
    expect(calculateTax(pack, local, facts("eligible"))).toMatchObject({ amountCents: 400_000, statutoryLiability: null, appliedExemption: null });
    const input = facts("ineligible"); input["terms.stateTransferBuyerBps"] = { value: 2500, provenance: "household_confirmed", asOf: at.toISOString() };
    expect(calculateTax(pack, state, input)).toMatchObject({ buyerCents: 100_000, sellerCents: 300_000, allocationBasis: "negotiated" });
    expect(calculateTax(pack, local, input)).toMatchObject({ buyerCents: 200_000, sellerCents: 200_000 });
  });

  it("publishes no unsupported local tax or zero and keeps Pittsburgh's two school districts as separate tasks", () => {
    const pack = load(2);
    expect(pack.rules.filter(rule => rule.effect.kind === "tax").map(rule => rule.ruleId).sort())
      .toEqual(["PA.tax.transfer"]);
    expect(pack.coverage.taxes.map(row => ({ scope: row.scope, components: row.componentIds, zero: row.zero })))
      .toEqual([{ scope: { state: "PA" }, components: ["PA.state.transfer"], zero: false }]);
    for (const id of ["PA.municipality.4210160000.transfer-review", "PA.municipality.4200361000.transfer-review", "PA.school.unified.4219170.transfer-review", "PA.school.unified.4202970.transfer-review",
      "PA.municipality.4200369584.transfer-review", "PA.school.unified.4221200.transfer-review", "PA.municipality.4204563264.transfer-review",
      "PA.school.unified.4219920.transfer-review", "PA.school.unified.4218990.transfer-review"])
      expect(pack.rules.find(rule => rule.ruleId === id)).toMatchObject({ effect: { kind: "task" }, effectiveFrom: null });
    expect(pack.rules.find(rule => rule.ruleId === "PA.school.unified.4202970.transfer-review")?.scope)
      .toMatchObject({ state: "PA", countySubdivisionGeoid: "4200361000", schoolDistrictGeoid: "4202970" });
  });

  it("joins pending source rights and truthful outside-drafter authorship without claiming in-use measurement or checks", () => {
    const pack = load(2), sidecar = evidence();
    expect(sidecar.authorship).toMatchObject({ author: "Codex", authorType: "ai_coding_agent", pipeline: "outside_RULES_drafter", draftingEnabled: false, checkingEnabled: false, paidSpendUsd: 0 });
    expect(sidecar.inventory).toMatchObject({ measured: false, householdDataUsed: false });
    expect(pack.readiness).toHaveLength(8);
    expect(pack.readiness.every(row => row.status === "pending" && row.reviewer === null && row.reviewedAt === null)).toBe(true);
    expect(pack.rules.every(rule => rule.status === "AI-drafted" && rule.reviewer === null && rule.lastVerifiedAt === null)).toBe(true);
    for (const source of pack.sources) {
      expect(source.permissionNotes).toMatch(/pending.*owner.*review.*import|owner.*review.*before.*import/i);
      const joined = sidecar.sources.find((row: { sourceId: string }) => row.sourceId === source.sourceId);
      expect(joined).toMatchObject({ url: source.url, status: 200 });
      expect(joined.rawSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(joined.normalizedTextBytes).toBeLessThanOrEqual(1_000_000);
      for (const snapshot of source.snapshots) expect(snapshot.hash).toBe(hashText(snapshot.text));
    }
    for (const rule of pack.rules) for (const citation of rule.citations) {
      const snapshot = pack.sources.find(source => source.sourceId === citation.sourceId)?.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash);
      expect(snapshot?.text).toContain(citation.quote);
    }
    expect(JSON.stringify(sidecar)).toMatch(/Pittsburgh[\s\S]*2%[\s\S]*3%|Pittsburgh[\s\S]*3%[\s\S]*2%/);
  });

  it("Philadelphia remains a cited gap when its independent enabling provision is unavailable", () => {
    const pack = load(2), sidecar = evidence();
    const row = pack.rules.find(rule => rule.ruleId === "PA.municipality.4210160000.transfer-review");
    expect(row).toMatchObject({ scope: { state: "PA", countySubdivisionGeoid: "4210160000" }, authorityKind: "explanation", effectiveFrom: null, effect: { kind: "task" } });
    expect(row?.reason).toMatch(/enabling|Sterling/i);
    expect(row?.citations.some(citation => citation.sourceId === "PA.public.philadelphia-transfer")).toBe(true);
    expect(sidecar.review.authorities).toEqual([]);
    expect(sidecar.review.agreements).toEqual([]);
    expect(sidecar.localResearch).toHaveProperty("enablingAuthorityGap");
  });

  it("Pittsburgh's explanatory conflict pins both actual conflicting government guidance snapshots", () => {
    const pack = load(2);
    const row = pack.rules.find(rule => rule.ruleId === "PA.municipality.4200361000.transfer-review")!;
    expect(row).toMatchObject({ authorityKind: "explanation", effectiveFrom: null, effect: { kind: "task" } });
    for (const [sourceId, rate] of [["PA.public.allegheny-transfer-guidance", "3%"], ["PA.public.pittsburgh-finance-guidance", "2%"]]) {
      const citation = row.citations.find(citation => citation.sourceId === sourceId);
      expect(citation, sourceId).toBeDefined();
      const snapshot = pack.sources.find(source => source.sourceId === sourceId)?.snapshots.find(snapshot => snapshot.hash === citation?.snapshotHash);
      expect(snapshot?.text).toContain(rate);
      expect(snapshot?.text).toContain(citation?.quote);
    }
  });

  it("every sidecar UTC receipt uses an explicit Z suffix", () => {
    const receipts: unknown[] = [];
    const walk = (value: unknown) => {
      if (Array.isArray(value)) for (const child of value) walk(child);
      else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
        if (key === "checkedAtUtc") receipts.push(child);
        else walk(child);
      }
    };
    walk(evidence());
    expect(receipts.length).toBeGreaterThan(0);
    for (const receipt of receipts) expect(receipt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  });

  it("disclosure's two timestamped viewer URLs explicitly document their identical saved response bytes", () => {
    const sidecar = evidence();
    const source = sidecar.sources.find((row: { sourceId: string }) => row.sourceId === "PA.public.disclosure");
    const receipts = ["?67&", "?83&"].map(prefix => sidecar.retrievals.find((row: { url: string }) => row.url.includes(`view-statute${prefix}`) && row.url.endsWith("ttl=68")));
    for (const receipt of receipts) expect(receipt).toMatchObject({ status: 200, bytes: 2328678, rawSha256: "7d2cf7c5b36364ae1974035a17d9fc0bcd23150b2a44f44def9b246b35f8a055" });
    expect(source.review).toMatch(/saved.*bodies.*byte.identical/i);
    expect(source.review).toContain("?67");
    expect(source.review).toContain("?83");
  });

  it("every real-release citation is a short exact excerpt of its unchanged pinned snapshot", () => {
    const pack = load(2);
    const citations = [...pack.rules.flatMap(rule => [...rule.citations, ...(rule.effect.kind === "tax" ? rule.effect.exemptions.flatMap(exemption => exemption.citations) : [])]),
      ...pack.coverage.topics.flatMap(row => row.citations), ...pack.coverage.taxes.flatMap(row => row.citations),
      ...pack.countyTimeZones.flatMap(row => row.citations), ...pack.calendars.flatMap(row => row.citations)];
    for (const citation of citations) {
      expect(citation.quote.trim().split(/\s+/).length, `${citation.sourceId}: ${citation.locator.section}`).toBeLessThanOrEqual(25);
      const snapshot = pack.sources.find(source => source.sourceId === citation.sourceId)?.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash);
      expect(snapshot?.text).toContain(citation.quote);
      expect(snapshot?.hash).toBe(hashText(snapshot!.text));
    }
  });
});
