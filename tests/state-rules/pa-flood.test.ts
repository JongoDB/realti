import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { selectRuleVersion } from "../../lib/state-rules/selection";
import { hashText, ruleContentHash, statePackSchema, type Facts, type StatePack } from "../../lib/state-rules/model";

const load = () => statePackSchema.parse(JSON.parse(readFileSync(new URL("../../data/state-packs/PA/1.json", import.meta.url), "utf8")));
const loadEvidence = (): unknown => JSON.parse(readFileSync(new URL("../../data/state-packs/PA/evidence.json", import.meta.url), "utf8"));
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const httpsUrl = z.url({ protocol: /^https$/ });
const postingRecord = z.object({ sourceId: z.string().min(1), url: httpsUrl, snapshotHash: sha256, rawSha256: sha256,
  status: z.literal(200), evidenceRole: z.literal("act74_posting"), postingDate: z.iso.date(), checkedAtUtc: z.iso.datetime({ offset: true }) });
const successfulRetrieval = z.object({ url: httpsUrl, finalUrl: httpsUrl.optional(), status: z.literal(200), rawSha256: sha256 });
const evidenceLedger = z.object({ sources: z.array(z.unknown()), retrievals: z.array(z.unknown()) });
function isDepartmentUrl(value: string) {
  const url = new URL(value);
  return !url.username && !url.password && (!url.port || url.port === "443")
    && (["insurance.pa.gov", "www.insurance.pa.gov"].includes(url.hostname)
      || (["pa.gov", "www.pa.gov"].includes(url.hostname) && url.pathname.startsWith("/agencies/insurance/")));
}

// Test-only PACK invariant. The generic schema cannot establish legal posting.
// No source/sidecar metadata below is created or upgraded in the production files.
function assertFloodPostingEvidence(pack: StatePack, rawEvidence: unknown): void {
  statePackSchema.parse(pack);
  for (const rule of pack.rules.filter(row => row.ruleId === "PA.disclosure.flood-notice" && row.effectiveFrom !== null)) {
    const ledger = evidenceLedger.safeParse(rawEvidence);
    const proven = ledger.success && ledger.data.sources.some(raw => {
      const parsed = postingRecord.safeParse(raw); if (!parsed.success) return false;
      const proof = parsed.data;
      if (!isDepartmentUrl(proof.url) || proof.checkedAtUtc.slice(0, 10) < proof.postingDate) return false;
      const source = pack.sources.find(row => row.sourceId === proof.sourceId && row.url === proof.url && !row.synthetic);
      const snapshot = source?.snapshots.find(row => row.hash === proof.snapshotHash);
      if (!snapshot || snapshot.retrievedAt.slice(0, 10) < proof.postingDate) return false;
      if (!rule.citations.some(row => row.sourceId === proof.sourceId && row.snapshotHash === proof.snapshotHash && snapshot.text.includes(row.quote))) return false;
      const receipt = ledger.data.retrievals.some(row => {
        const parsed = successfulRetrieval.safeParse(row);
        return parsed.success && (parsed.data.url === proof.url || parsed.data.finalUrl === proof.url) && parsed.data.rawSha256 === proof.rawSha256;
      });
      const earliest = proof.postingDate > "2026-12-21" ? proof.postingDate : "2026-12-21";
      return receipt && rule.effectiveFrom === earliest;
    });
    if (!proven) throw new Error(`Act 74 posting evidence is required for ${rule.ruleId}@${rule.version}`);
  }
}

const flood = (pack: StatePack) => pack.rules.find(rule => rule.ruleId === "PA.disclosure.flood-notice")!;
const facts: Facts = Object.fromEntries(Object.entries({ "home.state": "PA", "terms.stage": "pre_offer", "terms.sellerDisclosureApplies": true }).map(([key, value]) => [key, { value, provenance: "household_confirmed", asOf: "2026-11-26T12:00:00Z" }]));

// This source is deliberately synthetic: it exercises the generic date/version
// mechanism, and never asserts that the Department has posted the information.
function datedFixture(posting: string) {
  const pack = load(); pack.fixtureOnly = true;
  const rule = flood(pack), text = `Synthetic posting fixture only: ${posting}. Not an actual Department publication.`;
  const hash = hashText(text);
  pack.sources.push({ sourceId: "synthetic.posting", url: "https://example.invalid/posting-fixture", publisher: "Test author", rights: "permitted_public", permissionNotes: "Original test-only text, never real import evidence.", synthetic: true, snapshots: [{ text, hash, retrievedAt: "2026-11-26T12:00:00Z", pages: [] }] });
  rule.citations.push({ sourceId: "synthetic.posting", snapshotHash: hash, locator: { section: "Synthetic posting date", page: null }, quote: text });
  rule.effectiveFrom = posting > "2026-12-21" ? posting : "2026-12-21";
  rule.effectiveDateBasis = "Synthetic fixture: later of the 60-day commencement and the synthetic posting date; not real posting evidence.";
  return statePackSchema.parse(pack);
}
// Local metadata fixture ONLY: no request was made and no Department posting is
// asserted. fixtureOnly prevents import; synthetic:false models the future
// independently sourced record which the invariant must be able to accept.
function postingMetadataFixture(postingDate: string) {
  const pack = load(); pack.fixtureOnly = true;
  const text = `Local test only: posting compliance metadata for ${postingDate}; not a real Department publication.`, hash = hashText(text);
  const sourceId = "local-only.posting-proof", url = "https://www.pa.gov/agencies/insurance/fixture-only/act74-posting";
  const checkedAtUtc = "2027-02-01T12:00:00Z", rawSha256 = hashText("Local fixture response bytes; no live source was fetched.");
  pack.sources.push({ sourceId, url, publisher: "Local test author", rights: "permitted_public", permissionNotes: "Original local test only; never real import evidence.", synthetic: false,
    snapshots: [{ text, hash, retrievedAt: checkedAtUtc, pages: [] }] });
  flood(pack).citations.push({ sourceId, snapshotHash: hash, locator: { section: "Local fixture posting metadata only", page: null }, quote: text });
  flood(pack).effectiveFrom = postingDate > "2026-12-21" ? postingDate : "2026-12-21";
  const proof = { sourceId, url, snapshotHash: hash, rawSha256, status: 200, evidenceRole: "act74_posting", postingDate, checkedAtUtc };
  const retrieval = { url, status: 200, rawSha256 };
  return { pack, ledger: { sources: [proof], retrievals: [retrieval] }, proof, retrieval };
}

const checks = (pack: StatePack) => pack.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: "pass" as const }));
const evaluate = (pack: StatePack, date: string) => createRuleEngine(pack, checks(pack)).evaluateRules(facts, date).proposals.find(proposal => proposal.rule.ruleId === flood(pack).ruleId);

describe("docs/specs/state-pa.md — Act 74 commencement and independent posting evidence", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-26T12:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("keeps the real notice unchecked and non-operative while the official posting date is not on file", () => {
    const pack = load(), rule = flood(pack);
    expect(() => assertFloodPostingEvidence(pack, loadEvidence())).not.toThrow();
    expect(rule).toMatchObject({ status: "AI-drafted", reviewer: null, lastVerifiedAt: null, effectiveFrom: null, effect: { kind: "task" } });
    expect(rule.effectiveDateBasis).toMatch(/posting.*not.*(?:file|established|known)/i);
    expect(pack.facts.some(fact => /post.*flood|flood.*post/i.test(fact.key))).toBe(false);
    for (const date of ["2026-12-20", "2026-12-21", "2027-01-01"]) {
      vi.setSystemTime(new Date(`${date}T12:00:00Z`));
      expect(createRuleEngine(pack, []).evaluateRules(facts, date).proposals.some(proposal => proposal.rule.ruleId === rule.ruleId)).toBe(false);
      // Even an in-memory passing check cannot manufacture an effective date.
      expect(evaluate(pack, date)).toMatchObject({ explanatoryOnly: true, calculation: null });
    }
  });

  it.each(["2026-12-21", "2027-01-05"])("rejects a pack date mutation %s without independent Department posting evidence", date => {
    const pack = load(); flood(pack).effectiveFrom = date;
    expect(statePackSchema.safeParse(pack).success).toBe(true);
    expect(() => assertFloodPostingEvidence(pack, loadEvidence())).toThrow(/posting evidence/i);
  });

  it("rejects synthetic posting as authority for a nonnull production notice date", () => {
    const pack = datedFixture("2027-01-05");
    expect(statePackSchema.safeParse(pack).success).toBe(true);
    expect(() => assertFloodPostingEvidence(pack, loadEvidence())).toThrow(/posting evidence/i);
  });

  it.each(["2026-12-01", "2026-12-21", "2027-01-05"])("accepts only a locally modeled complete posting record for %s, without claiming a real posting", postingDate => {
    const fixture = postingMetadataFixture(postingDate);
    expect(fixture.pack.fixtureOnly).toBe(true);
    expect(() => assertFloodPostingEvidence(fixture.pack, fixture.ledger)).not.toThrow();
  });

  it.each(["synthetic", "wrong-role", "non-department", "failed-status", "snapshot-mismatch", "raw-response-mismatch", "not-cited", "pre-commencement", "pre-posting"] as const)("rejects a locally modeled %s posting proof", mutation => {
    const f = postingMetadataFixture(mutation === "pre-commencement" ? "2026-12-01" : "2027-01-05");
    const source = f.pack.sources.find(row => row.sourceId === f.proof.sourceId)!;
    switch (mutation) {
      case "synthetic": source.synthetic = true; break;
      case "wrong-role": f.proof.evidenceRole = "act74_enactment"; break;
      case "non-department": source.url = f.proof.url = f.retrieval.url = "https://www.palegis.us/fixture-only/enactment"; break;
      case "failed-status": f.proof.status = f.retrieval.status = 403; break;
      case "snapshot-mismatch": f.proof.snapshotHash = "f".repeat(64); break;
      case "raw-response-mismatch": f.retrieval.rawSha256 = "f".repeat(64); break;
      case "not-cited": flood(f.pack).citations = flood(f.pack).citations.filter(row => row.sourceId !== f.proof.sourceId); break;
      case "pre-commencement": flood(f.pack).effectiveFrom = "2026-12-20"; break;
      case "pre-posting": flood(f.pack).effectiveFrom = "2027-01-04"; break;
    }
    expect(() => assertFloodPostingEvidence(f.pack, f.ledger)).toThrow(/posting evidence/i);
  });

  it.each([
    ["2026-12-01", "2026-12-20", false],
    ["2026-12-01", "2026-12-21", true],
    ["2027-01-05", "2026-12-21", false],
    ["2027-01-05", "2027-01-04", false],
    ["2027-01-05", "2027-01-05", true],
  ])("synthetic posting %s evaluated %s has operative notice %s", (posting, asOf, operative) => {
    const pack = datedFixture(posting);
    vi.setSystemTime(new Date(`${asOf}T12:00:00Z`));
    expect(Boolean(evaluate(pack, asOf) && !evaluate(pack, asOf)?.explanatoryOnly)).toBe(operative);
    expect(flood(pack).effectiveFrom).toBe(posting > "2026-12-21" ? posting : "2026-12-21");
    expect(evaluate(pack, asOf)?.calculation ?? null).toBeNull();
  });

  it("selects the future version only at its own effective boundary without rewriting the old pin", () => {
    const pack = datedFixture("2026-12-01"), original = structuredClone(flood(pack));
    const replacement = { ...structuredClone(original), version: 2, effectiveFrom: "2027-02-01", effectiveDateBasis: "Synthetic future revision boundary only." };
    pack.rules.push(replacement);
    expect(selectRuleVersion(pack.rules.filter(rule => rule.ruleId === original.ruleId), facts, "2027-01-31")?.selected?.version).toBe(1);
    expect(selectRuleVersion(pack.rules.filter(rule => rule.ruleId === original.ruleId), facts, "2027-02-01")?.selected?.version).toBe(2);
    expect(pack.rules.find(rule => rule.ruleId === original.ruleId && rule.version === 1)).toEqual(original);
  });
});
