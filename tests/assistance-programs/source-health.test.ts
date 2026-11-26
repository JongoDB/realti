import { readFileSync } from "node:fs";
import { hashText } from "@/lib/state-rules/model";
import * as catalogs from "@/lib/assistance-programs/catalog";
import { ingestSource } from "@/lib/state-rules/sources";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "@/lib/db/schema";
import { rulesOverview } from "@/lib/state-rules/admin";
import { registerSource } from "@/lib/state-rules/sources";
import AdminPage from "@/app/admin/state-rules/page";
import { actorId, resetStorage } from "../state-rules/storage-fixtures";
const mocks = vi.hoisted(() => ({ db: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: mocks.db }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.session }));
vi.mock("@/lib/state-rules/review-admin", () => ({ rulesReviewOverview: async () => ({}), rulesReviewItem: vi.fn(), rulesReviewRule: vi.fn(), rulesReviewSource: vi.fn() }));
vi.mock("@/app/admin/state-rules/review-panel", () => ({ RuleReviewPanel: () => null }));
vi.mock("@/components/realti/site-header", () => ({ SiteHeader: () => null }));
vi.mock("@/app/admin/state-rules/actions", () => ({ registerSourceAction: vi.fn(), ingestSourceAction: vi.fn(), settleReservationAction: vi.fn() }));
let db: PGlite;
describe("docs/specs/cash-to-close.md — assistance in RULES source health", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-26T13:00:00Z"));
    db = await resetStorage(); mocks.db.mockReturnValue(drizzle(db, { schema }));
    mocks.session.mockResolvedValue({ user: { id: actorId, email: "owner@example.invalid", name: "Owner" } });
    vi.stubEnv("RULES_ADMIN_EMAIL", "owner@example.invalid"); vi.stubEnv("RULES_LIVE_ENABLED", "false");
  });
  afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); await db?.close(); });
  it("shows rights-pending registration as disabled without a due date or projected provider spend", async () => {
    const sourceId = "phfa.reference.appendix-a-primary.v1";
    await registerSource(db, { sourceId, canonicalUrl: "https://www.phfa.org/forms/sellersguide/appendices/a.pdf", publisher: "Pennsylvania Housing Finance Agency", rights: "unknown", permissionNotes: "Rights pending owner approval; no full-text baseline.", allowedHost: "www.phfa.org", allowedPath: "/forms/sellersguide/appendices/a.pdf", intervalDays: 30, maxPdfPages: 6 });
    await db.query("UPDATE rule_sources SET next_due_at='2025-01-01T00:00:00Z' WHERE source_id=$1", [sourceId]);
    const view = await rulesOverview({ sourceId });
    expect(view.sourceDemand).toBe(0);
    const before = (await db.query("SELECT source_id,health,last_success_at,last_attempt_at FROM rule_sources ORDER BY source_id")).rows;
    const html = renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve({ sourceId }) }));
    expect(html).toContain("Automated source checks disabled");
    expect(html).not.toContain("Source check overdue");
    expect(html).not.toMatch(/<dt>Next check due<\/dt>/);
    expect((await db.query("SELECT source_id,health,last_success_at,last_attempt_at FROM rule_sources ORDER BY source_id")).rows).toEqual(before);
    expect((await db.query("SELECT id FROM rule_usage")).rows).toEqual([]);
    expect((await db.query("SELECT id FROM rule_jobs")).rows).toEqual([]);
  });
  it("keeps known-source overdue health and a persistent catalog Needs review marker separate from disabled automation", async () => {
    const fixture = catalogs.parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
    const oldText = "Reviewed synthetic reference text.\n", changedText = "CHANGED_SOURCE_BODY_CANARY " + "synthetic public reference. ".repeat(1000);
    for (const item of [...fixture.records, ...fixture.countyLimits]) for (const source of item.sources) {
      source.rulesSourceId = "fixture-" + source.rulesSourceId;
      source.url = "https://agency.example.gov/" + source.rulesSourceId;
      source.publisher = "Synthetic public reference agency";
      source.rights = "public_government";
      source.reviewedSnapshotHash = hashText(oldText);
    }
    const catalog = catalogs.parseAssistanceCatalog(fixture);
    vi.spyOn(catalogs, "loadAssistanceCatalogs").mockReturnValue([catalog]);
    const source = catalogs.catalogSources(catalog).find(value => value.rulesSourceId.includes("appendix-a-primary"))!;
    const sourceId = source.rulesSourceId, url = new URL(source.url);
    await registerSource(db, { sourceId, canonicalUrl: source.url, publisher: source.publisher, rights: "public_government", permissionNotes: "Synthetic local fixture only; no assertion of PHFA retention rights.", allowedHost: url.hostname, allowedPath: url.pathname, intervalDays: 30, maxPdfPages: 6 });
    async function check(text: string, now: Date) {
      return ingestSource(db, sourceId, { env: {}, now, idempotencyKey: crypto.randomUUID(),
        preflight: async target => ({ finalUrl: target.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
        ingestor: { kind: "memory", async fetch(target) { return { ok: true, evidence: { text, finalUrl: target.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } }; } },
      });
    }
    expect(await check(oldText, new Date("2026-11-26T13:00:00Z"))).toMatchObject({ status: "success" });
    vi.setSystemTime(new Date("2027-02-01T13:00:00Z"));
    const overdue = renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve({ sourceId }) }));
    expect(overdue).toContain("Source check overdue");
    expect(await check(changedText, new Date())).toMatchObject({ status: "success" });
    for (let index = 0; index < 2; index++) {
      if (index) { vi.setSystemTime(new Date("2027-02-01T14:00:00Z")); expect(await check(changedText, new Date())).toMatchObject({ status: "success" }); }
      const before = await Promise.all([db.query("SELECT * FROM rule_source_observations ORDER BY id"), db.query("SELECT * FROM rule_jobs ORDER BY id"), db.query("SELECT * FROM rule_usage ORDER BY id")]);
      const view = await rulesOverview({ sourceId });
      expect(view.selectedSource?.referenceHealth).toMatchObject({ needsReview: true });
      const html = renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve({ sourceId }) }));
      expect(html).toContain("Needs review"); expect(html).not.toContain("CHANGED_SOURCE_BODY_CANARY");
      expect(await Promise.all([db.query("SELECT * FROM rule_source_observations ORDER BY id"), db.query("SELECT * FROM rule_jobs ORDER BY id"), db.query("SELECT * FROM rule_usage ORDER BY id")])).toEqual(before);
    }
  });

  it.each([
    ["phfa.reference.appendix-a-primary.v1", ["phfa.reference.appendix-a-primary.v1", "phfa.reference.appendix-a-pm.v1"]],
    ["phfa.reference.kfit.v1", ["phfa.reference.kfit.v1"]],
  ])("bounds metadata to selected %s and its declared mirror dependencies", async (sourceId, expectedIds) => {
    const { readAssistanceSourceHealth } = await import("@/lib/assistance-programs/source-health");
    const catalog = catalogs.loadAssistanceCatalog("PA")!;
    const query = vi.spyOn(db, "query");
    // Both drivers execute the same SQL; PGlite omits node-postgres' result oid.
    await readAssistanceSourceHealth(drizzle(db, { schema }) as unknown as Parameters<typeof readAssistanceSourceHealth>[0], [sourceId as string], new Date(), false, [catalog]);
    const reads = query.mock.calls.filter(([statement]) => typeof statement === "string" && statement.includes('FROM rule_sources s WHERE s.source_id IN'));
    expect(reads).toHaveLength(1);
    expect(new Set(reads[0][1] as unknown[])).toEqual(new Set(expectedIds));
  });

});
