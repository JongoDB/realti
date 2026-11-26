import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { hashText, readinessKeys, statePackSchema, topics } from "../../lib/state-rules/model";
import { ruleTextMaxBytes } from "../../lib/limits";

const directory = new URL("../../data/state-packs/PA/", import.meta.url);
const pack = () => statePackSchema.parse(JSON.parse(readFileSync(new URL("1.json", directory), "utf8")));
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const https = z.url({ protocol: /^https$/ });
// The sidecar is research provenance, not an alternative pack/rights protocol.
// Additional explanatory fields may accompany these agreed required records.
const evidenceSchema = z.object({
  schemaVersion: z.literal(1),
  retrievals: z.array(z.object({ url: https, finalUrl: https.optional(), checkedAtUtc: z.iso.datetime({ offset: true }), status: z.number().int().min(100).max(599),
    bytes: z.number().int().nonnegative(), rawSha256: sha, contentType: z.string().nullable() }).passthrough()).min(1),
  sources: z.array(z.object({ sourceId: z.string().min(1), url: https, rawSha256: sha, snapshotHash: sha,
    extraction: z.literal("manual actual-text excerpt") }).passthrough()).min(1),
  gaps: z.array(z.object({ key: z.string().min(1), reason: z.string().min(1) }).passthrough()),
  rights: z.record(z.string(), z.unknown()),
}).passthrough();
const evidence = () => evidenceSchema.parse(JSON.parse(readFileSync(new URL("evidence.json", directory), "utf8")));
const ids = [
  "agency.consumer-notice", "agency.buyer-agreement", "contract.review", "contract.inspection", "contract.inspection-response",
  "contract.mortgage-commitment", "contract.appraisal", "contract.deposit-delivery", "escrow.verify", "contract.title-order",
  "disclosure.regime", "disclosure.review", "disclosure.flood-notice", "disclosure.scope", "condo.resale", "planned-community.resale",
  "settlement.prepare", "homestead.ask", "homestead.march", "homestead.philadelphia", "tax.transfer", "tax.liability", "uo.context",
  "property-regime.context", "sale-prices.context",
].map(id => `PA.${id}`).sort();
const citations = (value: ReturnType<typeof pack>) => [
  ...value.rules.flatMap(rule => rule.citations), ...value.countyTimeZones.flatMap(row => row.citations),
  ...value.coverage.topics.flatMap(row => row.citations), ...value.coverage.taxes.flatMap(row => row.citations),
  ...value.calendars.flatMap(row => row.citations),
];

describe("docs/specs/state-pa.md — production PA candidate evidence and coverage", () => {
  beforeEach(() => { vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("PA evidence tests must never access the network")); });
  afterEach(() => vi.restoreAllMocks());

  it("strictly parses the real 25-rule inventory while Philadelphia remains an undated City follow-up", () => {
    const value = pack();
    expect(value).toMatchObject({ schemaVersion: 1, state: "PA", release: 1, fixtureOnly: false });
    expect(value.rules.map(rule => rule.ruleId).sort()).toEqual(ids);
    expect(statePackSchema.safeParse({ ...value, inventedPackField: true }).success).toBe(false);
    const philly = value.rules.find(rule => rule.ruleId === "PA.homestead.philadelphia")!;
    expect(philly).toMatchObject({ effectiveFrom: null, scope: { state: "PA", countyFips: "42101" }, effect: { kind: "task" } });
    expect(`${philly.statement} ${philly.reason} ${philly.effect.kind === "task" ? philly.effect.label : ""}`).toMatch(/ask the city of philadelphia/i);
  });

  it("retains all eight readiness gaps and never grants file-based confirmation", () => {
    const value = pack();
    expect(value.readiness.map(row => row.key).sort()).toEqual([...readinessKeys].sort());
    for (const row of value.readiness) expect(row).toMatchObject({ status: "pending", reviewer: null, reviewedAt: null });
    for (const rule of value.rules) expect(rule).toMatchObject({ version: 1, status: "AI-drafted", reviewer: null, lastVerifiedAt: null });
  });

  it("records Codex authorship outside the disabled RULES drafter without claiming human authorship or checks", () => {
    expect(evidence().authorship).toMatchObject({ author: "Codex", authorType: "ai_coding_agent", pipeline: "outside_RULES_drafter", draftingEnabled: false, checkingEnabled: false, paidSpendUsd: 0 });
    const readme = readFileSync(new URL("README.md", directory), "utf8");
    expect(readme).toMatch(/AI coding agent Codex/);
    expect(readme).toMatch(/not human-authored/i);
    expect(readme).toMatch(/owner must review each rule/i);
  });

  it("uses source formats supported by the unchanged RULES HTML/PDF ingestion path", () => {
    const provenance = evidence();
    for (const source of pack().sources) {
      const record = provenance.sources.find(row => row.sourceId === source.sourceId)!;
      const mime = String(record.contentType).split(";")[0].trim().toLowerCase();
      expect(["text/html", "application/xhtml+xml", "application/pdf"], source.sourceId).toContain(mime);
      if (mime === "application/pdf") expect(new URL(source.url).pathname).toMatch(/\.pdf$/);
    }
  });

  it("registers bounded official documents rather than full codes that exceed ingestion's text limit", () => {
    for (const record of evidence().sources) {
      expect(record.normalizedTextBytes, record.sourceId).toEqual(expect.any(Number));
      expect(Number(record.normalizedTextBytes), record.sourceId).toBeGreaterThan(0);
      expect(Number(record.normalizedTextBytes), record.sourceId).toBeLessThanOrEqual(ruleTextMaxBytes);
    }
  });

  it("excludes licensed form sources, invented contract periods and fees", () => {
    const value = pack();
    for (const source of value.sources) {
      const url = new URL(source.url);
      expect(url.hostname).not.toMatch(/(?:^|\.)(?:parealtors\.org|parealtor\.org)$/i);
      expect(url.pathname).not.toMatch(/members?-only|standard-forms|buyer-agency-contract|standard-agreement-for-the-sale/i);
      expect(source.synthetic).toBe(false);
      expect(["public_government", "permitted_public"]).toContain(source.rights);
    }
    expect(JSON.stringify(value)).not.toMatch(/https?:[^\s"]*parealtors\.org/i);
    expect(value.rules.filter(rule => rule.effect.kind === "fee")).toEqual([]);
    const dated = value.rules.filter(rule => rule.effect.kind === "period");
    expect(dated.map(rule => rule.ruleId)).toEqual(["PA.homestead.march"]);
    for (const rule of dated) {
      expect(rule.effect).toMatchObject({ annual: { month: 3, day: 1 }, anchor: "events.closing" });
      expect(rule.effect).not.toHaveProperty("offset");
    }
    for (const rule of value.rules.filter(rule => rule.ruleId.startsWith("PA.contract."))) expect(rule.effect.kind).toBe("task");
  });

  it("joins actual retrieval metadata to every cited short snapshot and keeps owner rights review pending", () => {
    const provenance = evidence(), value = pack();
    expect(new Set(provenance.sources.map(row => row.sourceId)).size).toBe(provenance.sources.length);
    expect(provenance.sources.map(row => row.sourceId).sort()).toEqual(value.sources.map(row => row.sourceId).sort());
    for (const source of value.sources) {
      expect(source.permissionNotes).toMatch(/pending[^.]*owner[^.]*review[^.]*import|owner[^.]*review[^.]*before[^.]*import/i);
      const record = provenance.sources.find(row => row.sourceId === source.sourceId)!;
      expect(record.url).toBe(source.url);
      expect(provenance.retrievals.some(row => (row.url === source.url || row.finalUrl === source.url) && row.status === 200 && row.bytes > 0 && row.rawSha256 === record.rawSha256)).toBe(true);
      expect(source.snapshots.some(snapshot => snapshot.hash === record.snapshotHash)).toBe(true);
      for (const snapshot of source.snapshots) expect(hashText(snapshot.text)).toBe(snapshot.hash);
    }
    for (const citation of citations(value)) {
      const source = value.sources.find(row => row.sourceId === citation.sourceId)!;
      const snapshot = source.snapshots.find(row => row.hash === citation.snapshotHash)!;
      expect(snapshot.text).toContain(citation.quote);
      expect(citation.quote.trim().split(/\s+/).length, `${citation.sourceId}: ${citation.locator.section}`).toBeLessThanOrEqual(25);
    }
    expect(JSON.stringify(provenance.rights)).toMatch(/3\.44/);
    expect(JSON.stringify(provenance.rights)).toMatch(/footer|for.profit/i);
  });

  it("excludes editorial source/authority notes and commercial footer text from rule snapshots", () => {
    for (const source of pack().sources) for (const snapshot of source.snapshots) {
      expect(snapshot.text).not.toMatch(/(?:^|\n)\s*(?:Source|Authority|Cross References|VerDate)\s*(?:\n|:|$)/i);
      expect(snapshot.text).not.toMatch(/The provisions of this §[^\n]*(?:adopted|amended)/i);
      expect(snapshot.text).not.toMatch(/No part of the information on this site may be reproduced/i);
    }
  });

  it("covers exactly 67 Pennsylvania county identifiers with the dated official GovInfo Eastern basis", () => {
    const value = pack();
    expect(value.countyTimeZones.map(row => row.countyFips).sort()).toEqual(Array.from({ length: 67 }, (_, index) => `42${String(index * 2 + 1).padStart(3, "0")}`));
    for (const row of value.countyTimeZones) {
      expect(row.zones).toEqual(["America/New_York"]);
      const urls = row.citations.map(citation => value.sources.find(source => source.sourceId === citation.sourceId)!.url);
      expect(urls.some(url => new URL(url).hostname === "www.govinfo.gov" && /CFR-2025-title49-vol1-sec71-[45]\.(?:pdf|xml)$/.test(new URL(url).pathname))).toBe(true);
    }
  });

  it("keeps the flood posting and Philadelphia effective-date evidence gaps explicit", () => {
    const value = pack(), provenance = evidence();
    expect(value.rules.find(rule => rule.ruleId === "PA.disclosure.flood-notice")).toMatchObject({ effectiveFrom: null, status: "AI-drafted" });
    expect(value.facts.some(fact => /flood.*post|post.*flood/i.test(fact.key))).toBe(false);
    expect(provenance.gaps.some(gap => /flood|posting|act.?74/i.test(`${gap.key} ${gap.reason}`))).toBe(true);
    expect(provenance.gaps.some(gap => /philadelphia|homestead/i.test(`${gap.key} ${gap.reason}`))).toBe(true);
  });

  it("covers nine topics with two limited not-applicable records, county-only sale data and no filler work", () => {
    const value = pack();
    expect(value.coverage.topics.map(row => row.topic).sort()).toEqual([...topics].sort());
    const absent = value.coverage.topics.filter(row => row.status === "not_applicable");
    expect(absent.map(row => row.topic).sort()).toEqual(["attorney_review", "option_due_diligence"]);
    for (const row of absent) { expect(row.scope).toEqual({ state: "PA" }); expect(row.reason).toMatch(/automatic|shared.pack/i); }
    for (const row of value.coverage.topics.filter(row => row.status === "covered")) expect(row.ruleIds.length).toBeGreaterThan(0);
    expect(value.coverage.topics.find(row => row.topic === "sale_prices")?.scope).toEqual({ state: "PA", countyFips: "42003" });
    expect(value.rules.find(rule => rule.ruleId === "PA.sale-prices.context")?.scope).toEqual({ state: "PA", countyFips: "42003" });
    expect(value.coverage.localTopics).toEqual([{ topic: "disclosure", scopeField: "countySubdivisionGeoid" }]);
    expect(value.rules.some(rule => /^PA\.context(?:\.|$)/.test(rule.ruleId))).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
