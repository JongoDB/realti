import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashText, statePackSchema } from "../../lib/state-rules/model";

const directory = new URL("../../data/state-packs/PA/", import.meta.url);
const load = (release: number) => statePackSchema.parse(JSON.parse(readFileSync(new URL(`${release}.json`, directory), "utf8")));
const evidence = () => JSON.parse(readFileSync(new URL("3.evidence.json", directory), "utf8"));
const locals = ["4210160000", "4209179136", "4204563264"];

describe("docs/specs/state-pa.md — RLT-43 conditional municipal-certificate law and explicit local gaps", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-26T12:00:00Z")); vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline evidence only")); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("release 3 pins the current conditional U&O framework and its critical limits without a universal inspection claim", () => {
    const pack = load(3), row = pack.rules.find(rule => rule.ruleId === "PA.uo.context")!;
    expect(row).toMatchObject({ version: 2, effectiveFrom: "2024-12-01", effectiveAt: "as_of", authorityKind: "law", effect: { kind: "task" } });
    expect(row.appliesWhen).toEqual({ all: [{ eq: ["terms.stage", "under_contract"] }, { eq: ["terms.resaleInspectionApplies", true] }] });
    const quotes = row.citations.map(citation => citation.quote).join(" ");
    for (const phrase of ["A municipality requiring a use and occupancy certificate", "temporary use and occupancy certificate", "temporary access certificate",
      "necessary permits", "Within 12 months", "may not be shortened", "No new occupant", "at the discretion of code enforcement based on human habitability",
      "prior to purchase, shall not be subject", "53 Pa.C.S. Ch. 61"]) expect(quotes).toContain(phrase);
    expect(row.reason).toMatch(/not.*universal|does not.*require.*every|no.*universal/i);
    expect(row.reason).toMatch(/not.*365|never.*365/i);
    expect(row.reason).toMatch(/new.occupant|move.in/i);
    expect(row.reason).toMatch(/court|judgment/i);
  });

  it("all three municipalities remain under-contract cited task gaps without positive or not-applicable local coverage", () => {
    const pack = load(3);
    for (const geoid of locals) {
      const row = pack.rules.find(rule => rule.ruleId === `PA.municipality.${geoid}.resale-check`)!;
      expect(row).toMatchObject({ scope: { state: "PA", countySubdivisionGeoid: geoid }, authorityKind: "explanation", effectiveFrom: null,
        effectiveAt: "as_of", topic: "disclosure", phase: "under_contract", askRole: "title", effect: { kind: "task" } });
      expect(row.appliesWhen).toEqual({ eq: ["terms.stage", "under_contract"] });
      expect(row.citations.length).toBeGreaterThan(0);
      expect(row.reason).toMatch(/not on file|not established/i);
      expect(pack.coverage.topics.some(coverage => coverage.topic === "disclosure" && coverage.scope.countySubdivisionGeoid === geoid)).toBe(false);
    }
    expect(pack.coverage.localTopics).toEqual([{ topic: "disclosure", scopeField: "countySubdivisionGeoid", label: "Resale inspection/certificate" }]);
    expect(pack.rules.find(rule => rule.ruleId === "PA.municipality.4209179136.resale-check")?.reason).toMatch(/single.family|unchanged.use|exception/i);
  });

  it("reserves the title-confirmed local-certificate event without adding calendar arithmetic or changing earlier releases", () => {
    const pack = load(3), before = load(2);
    expect(pack.facts.find(fact => fact.key === "events.localCertificateDue"))
      .toMatchObject({ type: "event", askRole: "title", countsFromKey: "local_certificate_due" });
    for (const rule of before.rules.filter(rule => rule.ruleId !== "PA.uo.context")) expect(pack.rules.find(next => next.ruleId === rule.ruleId)).toEqual(rule);
    for (const fact of before.facts) expect(pack.facts.find(next => next.key === fact.key)).toEqual(fact);
    for (const source of before.sources) for (const snapshot of source.snapshots)
      expect(pack.sources.find(next => next.sourceId === source.sourceId)?.snapshots).toContainEqual(snapshot);
    for (const [name, hash] of Object.entries({ "1.json": "c425d79c6b7c24527ee58e6aaa69144c2cba1f75b6160ee664feb715005d88ff",
      "evidence.json": "fa14fdca2a432038c7b730ce8496330dcdaebc69f594cd1e46748004c29182a9",
      "2.json": "9e9610d01c6648b5f8f5032d395af1b8cfd77c6291c793e1de12c1c9d585a946",
      "2.evidence.json": "0e2fbc9110dcf98123e7f8a72cbfe51ccce879dd903b5396f149ddca6e5ee2af" }))
      expect(createHash("sha256").update(readFileSync(new URL(name, directory))).digest("hex")).toBe(hash);
    expect(pack.rules.filter(rule => rule.effect.kind === "period")).toEqual(before.rules.filter(rule => rule.effect.kind === "period"));
  });

  it("appends a full normative snapshot using the original successful receipt and never registers a blocked response as law", () => {
    const pack = load(3), sidecar = evidence();
    const source = pack.sources.find(source => source.sourceId === "PA.public.resale-certificates")!;
    const snapshot = source.snapshots.find(snapshot => snapshot.hash === "6e2064147ea329a7d172576cee87b736d3e94d56d4f8a31f60488e62e3bddb94")!;
    expect(snapshot).toMatchObject({ retrievedAt: "2026-11-26T15:20:02.052352Z", pages: [] });
    expect(snapshot.hash).toBe(hashText(snapshot.text));
    expect(snapshot.text).not.toMatch(/Deleted by amendment|Compiler|\bamended Oct\.|\badded Nov\./);
    const receipt = sidecar.sources.find((row: { sourceId: string }) => row.sourceId === source.sourceId);
    expect(receipt).toMatchObject({ checkedAtUtc: "2026-11-26T15:20:02.052352Z", status: 200,
      rawSha256: "f83c6f878215527dbc409b5affe892932cfed32d3c9cf37aca2546cdd1fef76d" });
    expect(receipt.snapshotHashes).toContain(snapshot.hash);
    expect(sidecar.sourceAccess.municipal).toHaveLength(6);
    expect(sidecar.sourceAccess.stateLaw).toHaveLength(2);
    for (const receipt of [...sidecar.sourceAccess.municipal, ...sidecar.sourceAccess.stateLaw]) {
      expect(receipt).toMatchObject({ status: 403 });
      expect(receipt.rawSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(receipt.checkedAtUtc).toMatch(/Z$/);
    }
    expect(sidecar.sourceAccess.optionalCounty).toMatchObject({ targetOutcome: "not_attempted_no_exact_published_target", newRequests: 0 });
  });

  it("every new U&O rule can satisfy RULES' one-current-snapshot-per-source evidence gate", () => {
    const before = load(2), pack = load(3);
    const priorVersions = new Set(before.rules.map(rule => `${rule.ruleId}:${rule.version}`));
    const added = pack.rules.filter(rule => !priorVersions.has(`${rule.ruleId}:${rule.version}`));
    expect(added).toHaveLength(4);
    for (const rule of added) {
      const bySource = new Map<string, Set<string>>();
      for (const citation of rule.citations) {
        const hashes = bySource.get(citation.sourceId) ?? new Set<string>();
        hashes.add(citation.snapshotHash); bySource.set(citation.sourceId, hashes);
      }
      for (const [sourceId, hashes] of bySource) expect([...hashes], `${rule.ruleId}: ${sourceId} can have only one current observation`).toHaveLength(1);
      const dates = rule.citations.filter(citation => citation.sourceId === "PA.public.resale-certificates-2024");
      expect(dates.map(citation => citation.quote)).toEqual(["This act shall take effect in 60 days.", "The 2nd day of October, A.D. 2024."]);
      const snapshot = pack.sources.find(source => source.sourceId === "PA.public.resale-certificates-2024")!.snapshots
        .find(snapshot => snapshot.hash === dates[0].snapshotHash)!;
      expect(snapshot.text).toContain(dates[0].quote);
      expect(snapshot.text).toContain(dates[1].quote);
    }
  });

  it("records RLT-173 without hiding v1's missing approval pin or rewriting a computed law date", () => {
    const before = load(2), pack = load(3);
    const prior = before.rules.find(rule => rule.ruleId === "PA.uo.context")!;
    const current = pack.rules.find(rule => rule.ruleId === "PA.uo.context")!;
    const pinned = prior.citations.map(citation => before.sources.find(source => source.sourceId === citation.sourceId)!.snapshots
      .find(snapshot => snapshot.hash === citation.snapshotHash)!.text).join("\n");
    expect(prior.effectiveFrom).toBe("2024-12-01");
    expect(pinned).toContain("This act shall take effect in 60 days.");
    expect(pinned).not.toContain("The 2nd day of October, A.D. 2024.");
    expect(current.effectiveFrom).toBe("2024-12-01");
    const dates = current.citations.filter(citation => citation.sourceId === "PA.public.resale-certificates-2024");
    expect(dates.map(citation => citation.quote)).toEqual(["This act shall take effect in 60 days.", "The 2nd day of October, A.D. 2024."]);
    expect(new Set(dates.map(citation => citation.snapshotHash)).size).toBe(1);
    for (const geoid of locals) expect(pack.rules.find(rule => rule.ruleId === `PA.municipality.${geoid}.resale-check`)?.effectiveFrom).toBeNull();
    expect(evidence().knownLimitations, "The sidecar must disclose the computed-date checker limitation").toBeDefined();
    const limitation = evidence().knownLimitations.find((row: { issue: string }) => row.issue === "RLT-173");
    expect(limitation).toMatchObject({ code: "dates_missing", ruleId: "PA.uo.context",
      v1: { approvalDatePinned: false, delayClausePinned: true }, v2: { approvalDatePinned: true, delayClausePinned: true },
      noHistoricalRewrite: true, newLocalTasksHaveComputedEffectiveStart: false });
    const readme = readFileSync(new URL("README.md", directory), "utf8");
    expect(readme).toContain("RLT-173");
    expect(readme).toContain("dates_missing");
  });

  it("quotes the real issuance preface with the no-violation condition without inventing a missing statutory clause", () => {
    const pack = load(3);
    const preface = "A municipality requiring a use and occupancy certificate shall issue the certificate in the following manner:";
    const condition = "If the municipal inspection reveals no violations.";
    const ids = ["PA.uo.context", ...locals.map(geoid => `PA.municipality.${geoid}.resale-check`)];
    for (const id of ids) {
      const rule = pack.rules.find(rule => rule.ruleId === id)!;
      for (const quote of [preface, condition]) {
        const citation = rule.citations.find(citation => citation.sourceId === "PA.public.resale-certificates" && citation.quote === quote)!;
        expect(citation, `${id}: issuance meaning requires both actual statutory parts`).toBeDefined();
        expect(citation.snapshotHash).toBe("6e2064147ea329a7d172576cee87b736d3e94d56d4f8a31f60488e62e3bddb94");
        const snapshot = pack.sources.find(source => source.sourceId === citation.sourceId)!.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash)!;
        expect(snapshot.text).toContain(quote);
        expect(snapshot.hash).toBe(hashText(snapshot.text));
        expect(snapshot.text).toContain("(1) If the municipal inspection reveals no violations.\n\n(2) If the municipal inspection reveals at least one violation");
      }
    }
  });

  it("requires label-aware readers on every shared-database deployment before release 3 import", () => {
    const readme = readFileSync(new URL("README.md", directory), "utf8");
    expect(readme).toContain("every deployment that reads the shared database");
    expect(readme).toContain("both beta and production");
    expect(readme).toMatch(/before[^.]*import[^.]*release 3/i);
    expect(readme).toContain("readImportedRuleState");
    expect(readme).toContain("all stored releases");
    expect(readme).toContain("every state");
    expect(readme).toMatch(/older[^.]*strict[^.]*reject/i);
    expect(readme).toMatch(/no SQL step/);
  });

  it("keeps every actual quote short and pinned and all authorship, currentness and readiness claims pending", () => {
    const pack = load(3), sidecar = evidence();
    for (const rule of pack.rules) {
      expect(rule).toMatchObject({ status: "AI-drafted", reviewer: null, lastVerifiedAt: null });
      for (const citation of rule.citations) {
        expect(citation.quote.trim().split(/\s+/).length).toBeLessThanOrEqual(25);
        const snapshot = pack.sources.find(source => source.sourceId === citation.sourceId)?.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash);
        expect(snapshot?.text).toContain(citation.quote);
      }
    }
    expect(pack.readiness.every(row => row.status === "pending" && row.reviewer === null && row.reviewedAt === null)).toBe(true);
    expect(sidecar.authorship).toMatchObject({ author: "Codex", authorType: "ai_coding_agent", pipeline: "outside_RULES_drafter", draftingEnabled: false, checkingEnabled: false, paidSpendUsd: 0 });
    expect(sidecar.inventory).toMatchObject({ measured: false, householdDataUsed: false });
    expect(sidecar.currentness).toMatchObject({ independentlyChecked: false, exhaustiveAmendmentHistoryVerified: false });
    expect(sidecar.rights.status).toMatch(/pending.*owner.*review/i);
  });
});
