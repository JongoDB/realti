import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import * as sourceRights from "../../lib/state-rules/source-rights";
import { sourceCheckWindow, sourceOverdueDeadlines } from "../../lib/state-rules/freshness";
import { ingestSource, registerSource, sourceById } from "../../lib/state-rules/sources";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { ruleContentHash } from "../../lib/state-rules/model";
import { seedImportedRuleStatuses } from "../../lib/state-rules/review";
import { publicPdf } from "./source-fixtures";
import { resetStorage } from "./storage-fixtures";
import { sourceChangeFixture } from "./source-change-fixtures";

const pending = { ...publicPdf, rights: "unknown" as const, permissionNotes: "Public reference only; snapshot storage permission is pending." };
const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-no-live-calls", RULES_FIRECRAWL_CREDIT_CAP: "1000" };

describe("docs/specs/cash-to-close.md RLT-49: rights-pending source metadata has no ingestion obligations", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { vi.useRealTimers(); await db?.close(); });

  it("registers unknown-rights metadata without granting read-for-ingestion or creating operational records", async () => {
    await registerSource(db, pending);
    expect((await db.query("SELECT source_id,rights,permission_notes,health,last_attempt_at,last_success_at FROM rule_sources")).rows).toEqual([{
      source_id: pending.sourceId, rights: "unknown", permission_notes: pending.permissionNotes, health: "unknown", last_attempt_at: null, last_success_at: null,
    }]);
    await expect(sourceById(db, pending.sourceId)).rejects.toThrow("rights_denied");
    const preflight = vi.fn(), fetch = vi.fn();
    await expect(ingestSource(db, pending.sourceId, { now: new Date(), env: {}, idempotencyKey: crypto.randomUUID(), preflight, ingestor: { kind: "memory", fetch } })).rejects.toThrow("rights_denied");
    expect(preflight).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    for (const table of ["rule_jobs", "rule_usage", "rule_source_observations", "rule_source_snapshots", "rule_review_items", "rule_status_events"]) expect((await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows).toEqual([{ n: 0 }]);
  });

  it("separates safe registration metadata from strict ingestion permission", () => {
    expect(sourceRights.validateSourceRegistration).toBeTypeOf("function");
    expect(sourceRights.validateSourceRegistration(pending)).toEqual(pending);
    expect(() => sourceRights.validateSource(pending)).toThrow("rights_denied");
    expect(() => sourceRights.checkSourceUrl(pending, pending.canonicalUrl)).toThrow("rights_denied");
    expect(() => sourceRights.validateSourceRegistration({ ...pending, rights: "members_only" })).toThrow("rights_denied");
  });

  it("preserves immutable rights while allowing a separately approved source ID for the same URL", async () => {
    await registerSource(db, pending);
    await expect(db.query("UPDATE rule_sources SET rights='public_government' WHERE source_id=$1", [pending.sourceId])).rejects.toThrow("Rule source identity and rights are immutable");
    const approved = { ...publicPdf, sourceId: "separately-approved-source", permissionNotes: "Synthetic fixture: snapshot storage permission reviewed separately." };
    await registerSource(db, approved);
    expect(await sourceById(db, approved.sourceId)).toEqual(approved);
    await expect(sourceById(db, pending.sourceId)).rejects.toThrow("rights_denied");
    expect((await db.query("SELECT source_id,rights FROM rule_sources WHERE canonical_url=$1 ORDER BY source_id", [pending.canonicalUrl])).rows).toEqual([
      { source_id: pending.sourceId, rights: "unknown" }, { source_id: approved.sourceId, rights: "public_government" },
    ]);
  });

  it.each([
    "http://agency.example.gov/law.pdf", "https://user:password@agency.example.gov/law.pdf", "https://agency.example.gov/law.pdf?token=private",
    "https://agency.example.gov/law.pdf#private", "https://agency.example.gov:444/law.pdf",
    "https://agency.example.gov/mirror/PAR/agreement-of-sale.pdf", "https://www.parealtors.org/forms/agreement.pdf",
    "https://agency.example.gov/download?file=GCAAR1301.pdf",
  ])("keeps URL and licensed-form checks for metadata: %s", async canonicalUrl => {
    const url = new URL(canonicalUrl);
    await expect(registerSource(db, { ...pending, canonicalUrl, allowedHost: url.hostname, allowedPath: url.pathname })).rejects.toThrow();
    expect((await db.query("SELECT source_id FROM rule_sources")).rows).toEqual([]);
  });

  it.each(["https://127.0.0.1/law.pdf", "https://169.254.169.254/law.pdf", "https://[::1]/law.pdf", "https://host.internal/law.pdf"])("keeps private-address checks for metadata: %s", async canonicalUrl => {
    const url = new URL(canonicalUrl);
    await expect(registerSource(db, { ...pending, canonicalUrl, allowedHost: url.hostname, allowedPath: url.pathname })).rejects.toThrow("private_address");
    expect((await db.query("SELECT source_id FROM rule_sources")).rows).toEqual([]);
  });

  it("does not relax registered host/path or strict metadata shape", () => {
    expect(sourceRights.validateSourceRegistration).toBeTypeOf("function");
    for (const change of [{ allowedHost: "another.example.gov" }, { allowedPath: "/another.pdf" }, { applicantIncome: 50000 }, { maxPdfPages: 51 }]) {
      expect(() => sourceRights.validateSourceRegistration({ ...pending, ...change })).toThrow();
    }
  });

  it.each(["2027-07-01T00:00:00Z", "2027-07-02T00:00:00Z", "2035-07-02T00:00:00Z"])("has no interval or July obligation while rights are unknown at %s", at => {
    const source = { rights: "unknown" as const, intervalDays: 30, lastSuccessAt: "2026-05-31T12:00:00Z", nextDueAt: "2026-06-30T23:59:59Z" };
    expect(sourceCheckWindow(source, new Date(at))).toMatchObject({ due: false, overdue: false, annual: false });
    expect(sourceOverdueDeadlines(source, new Date(at))).toEqual([]);
    expect(sourceCheckWindow({ ...source, rights: "public_government" as const }, new Date(at))).toMatchObject({ due: true });
  });

  it("filters pending rights before both inventory and priority limits without starving allowed sources or creating July audits", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-06-30T12:00:00Z"));
    const f = await sourceChangeFixture(db);
    const dependentSourceId = "pending-dependent-source";
    const pendingIds = [dependentSourceId];
    await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,next_due_at)
      VALUES($1,'https://agency.example.gov/pending','Synthetic public agency','unknown','Storage permission pending','agency.example.gov','/pending','2026-06-01T12:00:00Z')`, [dependentSourceId]);
    const snapshot = f.pack.sources[0].snapshots[0];
    await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,fetched_at,page_map) VALUES($1,$2,$3,$4,'[]')", [dependentSourceId, snapshot.hash, snapshot.text, snapshot.retrievedAt]);
    const rule = { ...f.rule, version: 2, citations: [{ ...f.rule.citations[0], sourceId: dependentSourceId }] };
    // Preserve immutable source identities and the version-creation dependency
    // guard while proving a pending dependency cannot trigger status audits.
    await db.query("BEGIN");
    await db.query("INSERT INTO state_rule_versions(rule_id,version,envelope,content_hash,pack_id,origin) SELECT rule_id,2,$2,$3,pack_id,'import' FROM state_rule_versions WHERE rule_id=$1 AND version=1", [rule.ruleId, JSON.stringify(rule), ruleContentHash(rule)]);
    await db.query("INSERT INTO rule_version_sources(rule_id,version,source_id,snapshot_hash,quote,locator) VALUES($1,2,$2,$3,$4,$5)", [rule.ruleId, dependentSourceId, snapshot.hash, rule.citations[0].quote, JSON.stringify(rule.citations[0].locator)]);
    await db.query("COMMIT");
    await seedImportedRuleStatuses(db);
    // These are pre-existing valid schema rows, so the scheduler regression is
    // independently observable before registration learns metadata-only rights.
    for (let index = 0; index < 65; index++) {
      const sourceId = `a-rights-pending-${String(index).padStart(2, "0")}`;
      pendingIds.push(sourceId);
      await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,next_due_at)
        VALUES($1,$2,'Synthetic public agency','unknown','Storage permission pending','agency.example.gov',$3,'2026-06-01T12:00:00Z')`, [sourceId, `https://agency.example.gov/${sourceId}`, `/${sourceId}`]);
      if (index < 3) await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,created_at) VALUES('rule_source_priority',$1,$1,'pending','2020-01-01T00:00:00Z')", [sourceId]);
    }
    const allowedIds = ["z-allowed-inventory", "z-allowed-priority"];
    for (const sourceId of allowedIds) await registerSource(db, { ...publicPdf, sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`, allowedPath: `/${sourceId}`, maxPdfPages: 1 });
    await db.query("INSERT INTO rule_jobs(job_type,idempotency_key,source_id,state,created_at) VALUES('rule_source_priority',$1,$1,'pending','2021-01-01T00:00:00Z')", [allowedIds[1]]);
    const before = {
      sources: (await db.query("SELECT * FROM rule_sources WHERE source_id=ANY($1) ORDER BY source_id", [pendingIds])).rows,
      jobs: (await db.query("SELECT * FROM rule_jobs WHERE source_id=ANY($1) ORDER BY id", [pendingIds])).rows,
      observations: (await db.query("SELECT * FROM rule_source_observations WHERE source_id=ANY($1)", [pendingIds])).rows,
      projections: (await db.query("SELECT * FROM rule_status_projection")).rows,
      events: (await db.query("SELECT * FROM rule_status_events")).rows,
    };
    const calls: string[] = [], preflights: string[] = [];
    for (const at of ["2027-07-01T00:07:00Z", "2027-07-02T00:07:00Z", "2028-07-02T00:07:00Z"]) {
      vi.setSystemTime(new Date(at));
      await db.query("UPDATE rule_sources SET last_success_at=$2,next_due_at=$2::timestamptz+interval '30 days' WHERE source_id=$1", [f.sourceId, new Date()]);
      const result = await runSourceRecrawlBatch(db, { env, now: new Date(),
        preflight: async source => { preflights.push(source.sourceId); return { finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }; },
        ingestor: { kind: "memory", async fetch(source) { calls.push(source.sourceId); return { ok: true, evidence: {
          text: "Synthetic public reference.", finalUrl: source.canonicalUrl, retrievedAt: new Date().toISOString(), providerVersion: "fixture", parserVersion: "fixture",
          statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1,
        } }; } },
      });
      expect(result).toMatchObject({ code: "ok", attempted: at.startsWith("2027-07-02") ? 0 : 2, failed: 0 });
    }
    expect(calls.sort()).toEqual([...allowedIds, ...allowedIds].sort());
    expect(preflights.sort()).toEqual(calls);
    expect((await db.query("SELECT * FROM rule_sources WHERE source_id=ANY($1) ORDER BY source_id", [pendingIds])).rows).toEqual(before.sources);
    expect((await db.query("SELECT * FROM rule_jobs WHERE source_id=ANY($1) ORDER BY id", [pendingIds])).rows).toEqual(before.jobs);
    expect((await db.query("SELECT * FROM rule_source_observations WHERE source_id=ANY($1)", [pendingIds])).rows).toEqual(before.observations);
    expect((await db.query("SELECT * FROM rule_status_projection")).rows).toEqual(before.projections);
    expect((await db.query("SELECT * FROM rule_status_events")).rows).toEqual(before.events);
    expect((await db.query("SELECT id FROM rule_review_items")).rows).toEqual([]);
    expect((await db.query("SELECT u.id FROM rule_usage u JOIN rule_jobs j ON j.id=u.job_id WHERE j.source_id=ANY($1)", [pendingIds])).rows).toEqual([]);
  });
});
