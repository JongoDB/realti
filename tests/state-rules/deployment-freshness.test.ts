import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../lib/db/schema";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import { createStep } from "../../lib/steps/commands";
import { readPlanStepDetail } from "../../lib/plans/screen";
import { importStatePack } from "../../lib/state-rules/packs";
import { sourceCheckWindow } from "../../lib/state-rules/freshness";
import { runSourceRecrawlBatch } from "../../lib/state-rules/recrawl";
import { ingestSource } from "../../lib/state-rules/sources";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { confirmRule, ruleReviewOverview, ruleReviewRule } from "../../lib/state-rules/review";
import { ruleContentHash, type StatePack } from "../../lib/state-rules/model";
import { IngestionError, type FetchResult } from "../../lib/state-rules/source-types";
import { commandFixture } from "../deals/command-fixtures";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

const owner = { userId: actorId, email: "owner@example.invalid" };
const ownerEnv = { RULES_ADMIN_EMAIL: owner.email };
const enabled = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-unused-key", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
let db: PGlite;

describe("docs/specs/state-rules.md: deployment freshness for existing and imported sources", () => {
  beforeEach(async () => {
    db = await resetStorage();
    setTestDb(drizzle(db, { schema }) as unknown as AppDatabase);
  });
  afterEach(async () => {
    setTestDb(null);
    try { await db?.close(); } finally { vi.useRealTimers(); }
  });

  async function imported() {
    const pack = publicPack();
    // Three immutable versions share the same permitted legacy source; a stale
    // cached source deadline would otherwise fence all three at deployment.
    pack.rules = [1, 2, 3].map(version => ({ ...pack.rules[0], version }));
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/isolated", importedBy: actorId, connect: async () => db });
    const household = await commandFixture();
    const stepIds: string[] = [];
    for (const rule of pack.rules) {
      const citation = rule.citations[0];
      const made = await createStep(household.people.buyer, household.search.id, {
        title: rule.effect.kind === "task" ? rule.effect.label : rule.statement,
        reason: rule.reason, ownerRole: "buyer", domain: "general", sourceKind: "state_rule",
        sourceUrl: pack.sources[0].url, sourceQuote: citation.quote, sourceLocator: citation.locator.section,
        sourceRuleKey: rule.ruleId, sourceRuleVersion: String(rule.version),
      });
      if (!made.ok) throw new Error(made.code);
      stepIds.push(made.stepId);
    }
    return { pack, household, stepIds };
  }

  async function details(fixture: Awaited<ReturnType<typeof imported>>) {
    const sources = [];
    for (const stepId of fixture.stepIds) {
      const detail = await readPlanStepDetail(fixture.household.people.buyer, fixture.household.search.id, stepId);
      if (!detail.ok) throw new Error(detail.code);
      sources.push(detail.row.source);
    }
    return sources;
  }

  async function independentlyConfirm(pack: StatePack, at: Date) {
    for (const rule of pack.rules) {
      const evidence = await evidenceForRule(db, rule, pack, at);
      if (!evidence.ok) throw new Error(evidence.code);
      await db.query(`INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,findings,checked_at)
        VALUES($1,$2,'check',$3,$4,'pass','[]',$5)`, [rule.ruleId, rule.version, ruleContentHash(rule), evidence.evidenceHash, at]);
      expect(await confirmRule(db, owner, { ruleId: rule.ruleId, version: rule.version, expectedRevision: 1, basis: "Reviewed permitted public fixture evidence" }, ownerEnv, at))
        .toEqual({ ok: true, revision: 2 });
    }
  }

  it("a never-fetched real import is due on its persisted insertion day without mass fencing before day end", async () => {
    const fixture = await imported();
    const source = (await db.query<{ next_due_at: Date; last_success_at: Date | null; health: string }>("SELECT next_due_at,last_success_at,health FROM rule_sources")).rows[0];
    expect(source.last_success_at).toBeNull();
    expect(source.health).toBe("unknown");
    expect((await db.query("SELECT status,robots_decision FROM rule_source_observations")).rows).toEqual([{ status: "imported", robots_decision: "not_checked" }]);
    const today = new Date(source.next_due_at);
    today.setUTCHours(23, 59, 58, 0);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(today);
    let providerCalls = 0;
    const tick = (now: Date) => runSourceRecrawlBatch(db, {
      now, env: enabled,
      preflight: async () => { throw new IngestionError("robots_unavailable", "unavailable"); },
      ingestor: { kind: "memory", async fetch(): Promise<FetchResult> { providerCalls++; throw new Error("No provider work expected"); } },
    });
    expect(await tick(today)).toMatchObject({ code: "ok", attempted: 1, postponed: 1 });
    expect(providerCalls).toBe(0);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='source_overdue'")).rows).toEqual([]);
    const review = await ruleReviewOverview(db, owner, ownerEnv, today);
    expect(review.rules.map(rule => rule.status)).toEqual(["AI-drafted", "AI-drafted", "AI-drafted"]);
    for (const source of await details(fixture)) {
      expect(source.status).toBe("AI-drafted");
      expect(source.warnings).not.toContain("Source check overdue");
    }
    const deadline = new Date(today); deadline.setUTCHours(23, 59, 59, 0);
    expect(sourceCheckWindow({ intervalDays: 30, lastSuccessAt: null, nextDueAt: source.next_due_at }, today))
      .toMatchObject({ due: true, overdue: false, deadline });

    const tomorrow = new Date(deadline.getTime() + 1000);
    vi.setSystemTime(tomorrow);
    expect(await tick(tomorrow)).toMatchObject({ code: "ok" });
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='source_overdue'")).rows).toHaveLength(3);
    expect((await ruleReviewOverview(db, owner, ownerEnv, tomorrow)).rules.map(rule => rule.status))
      .toEqual(["needs-re-check", "needs-re-check", "needs-re-check"]);
    for (const source of await details(fixture)) expect(source.warnings).toContain("Source check overdue");
    expect((await db.query("SELECT last_success_at,health FROM rule_sources")).rows).toEqual([{ last_success_at: null, health: "unknown" }]);
  });

  it("a successful fetch ten days ago stays fresh in real Plan and review reads despite a stale insert-time deadline", async () => {
    const fixture = await imported();
    const checkedAt = new Date("2027-11-16T12:00:00Z"), deployAt = new Date("2027-11-26T12:00:00Z");
    const source = fixture.pack.sources[0], snapshot = source.snapshots[0];
    // Model the historical insert default on the first retrieval's day, so
    // setup itself has no genuine missed check requiring owner disposition.
    await db.query("UPDATE rule_sources SET next_due_at=$1", [checkedAt]);
    expect(await ingestSource(db, source.sourceId, {
      now: checkedAt, env: {}, idempotencyKey: "successful-retrieval-before-deploy",
      preflight: async () => ({ finalUrl: source.url, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch() { return { ok: true, evidence: {
        text: snapshot.text, finalUrl: source.url, retrievedAt: checkedAt.toISOString(), providerVersion: "fixture", parserVersion: "fixture",
        statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1,
      } }; } },
    })).toMatchObject({ status: "success" });
    await independentlyConfirm(fixture.pack, checkedAt);
    // Legacy cached/default deadline is deliberately stale; the actual successful
    // retrieval remains authoritative, rather than a fabricated new observation.
    await db.query("UPDATE rule_sources SET next_due_at=$1", [checkedAt]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(deployAt);
    const review = await ruleReviewOverview(db, owner, ownerEnv, deployAt);
    expect(review.rules).toHaveLength(3);
    for (const summary of review.rules) {
      expect(summary.status).toBe("Confirmed");
      const rule = await ruleReviewRule(db, owner, { ruleId: summary.ruleId, version: summary.version }, ownerEnv, deployAt);
      if (!rule) throw new Error("Expected loaded rule detail");
      expect(rule).toMatchObject({ status: "Confirmed", eligibleToConfirm: true });
      expect(rule.citations.every(citation => citation.current)).toBe(true);
    }
    for (const source of await details(fixture)) {
      expect(source.status).toBe("Confirmed");
      expect(source.warnings).not.toContain("Source check overdue");
    }
    const before = (await db.query("SELECT * FROM rule_sources")).rows;
    let providerCalls = 0;
    expect(await runSourceRecrawlBatch(db, {
      now: deployAt, env: enabled,
      preflight: async () => { throw new Error("Fresh source must not be fetched"); },
      ingestor: { kind: "memory", async fetch(): Promise<FetchResult> { providerCalls++; throw new Error("Fresh source must not be fetched"); } },
    })).toMatchObject({ code: "ok", attempted: 0 });
    expect(providerCalls).toBe(0);
    expect((await db.query("SELECT id FROM rule_review_items WHERE cause='source_overdue'")).rows).toEqual([]);
    expect((await db.query("SELECT * FROM rule_sources")).rows).toEqual(before);
    expect((await db.query("SELECT status FROM rule_status_projection ORDER BY version")).rows)
      .toEqual([{ status: "Confirmed" }, { status: "Confirmed" }, { status: "Confirmed" }]);
  });
});
