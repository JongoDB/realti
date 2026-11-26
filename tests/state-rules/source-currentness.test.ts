import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ingestSource, registerSource } from "@/lib/state-rules/sources";
import { snapshotEvidence } from "@/lib/state-rules/review-evidence";
import { historicalDatabase } from "./storage-fixtures";
import { fixturePreflight, pdfResult, publicPdf } from "./source-fixtures";

const mocks = vi.hoisted(() => ({ overview: vi.fn() }));
vi.mock("@/lib/state-rules/admin", () => ({ requireRulesAdmin: async () => ({ user: { id: "fixture-owner", name: "Owner", email: "owner@example.invalid" } }), rulesOverview: mocks.overview }));
vi.mock("@/lib/state-rules/review-admin", () => ({ rulesReviewOverview: async () => ({}) }));
vi.mock("@/app/admin/state-rules/review-panel", () => ({ RuleReviewPanel: () => null }));
vi.mock("@/components/realti/site-header", () => ({ SiteHeader: () => null }));
vi.mock("@/app/admin/state-rules/source-forms", () => ({ RegisterSourceForm: () => null, IngestSourceForm: () => null, SettleReservationForm: () => null }));
import AdminPage from "@/app/admin/state-rules/page";

describe("docs/specs/state-rules.md: source freshness without a live scheduler", () => {
  it("a June 30 snapshot stops being current after the missed July 1 window", async () => {
    const db = await historicalDatabase();
    try {
      await registerSource(db, publicPdf);
      if (!pdfResult.ok) throw new Error("Expected fixture evidence");
      const fixtureEvidence = pdfResult.evidence;
      const now = new Date("2027-06-30T12:00:00Z");
      const checked = await ingestSource(db, publicPdf.sourceId, { env: {}, now, idempotencyKey: "june30",
        preflight: fixturePreflight, ingestor: { kind: "memory", async fetch() { return { ok: true, evidence: { ...fixtureEvidence, retrievedAt: now.toISOString() } }; } },
      });
      expect(checked.status).toBe("success");
      const before = (await db.query("SELECT * FROM rule_sources")).rows;
      expect(await snapshotEvidence(db, publicPdf.sourceId, checked.hash!, new Date("2027-07-01T12:00:00Z"))).toMatchObject({ ok: true, current: true });
      expect(await snapshotEvidence(db, publicPdf.sourceId, checked.hash!, new Date("2027-07-02T00:00:00Z"))).toMatchObject({ ok: true, current: false });
      expect((await db.query("SELECT * FROM rule_sources")).rows).toEqual(before);
    } finally { await db.close(); }
  });

  it("the owner sees Source check overdue with scheduling disabled and the interval date still in the future", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-07-02T00:00:00Z"));
    try {
      mocks.overview.mockResolvedValue({ jobs: [], reservations: [], snapshots: [], enabled: false, period: "2027-07", usage: 0, cap: 0,
        sources: [{ ...publicPdf, id: "source-fixture", health: "healthy", lastAttemptAt: new Date("2027-06-30T12:00:00Z"), lastSuccessAt: new Date("2027-06-30T12:00:00Z"), nextDueAt: new Date("2027-07-30T23:59:59Z") }],
      });
      const html = renderToStaticMarkup(await AdminPage());
      expect(html).toContain("Source check overdue");
      expect(html).toContain("2027-07-01 23:59:59 UTC");
      expect(html).toContain("Live ingestion is off.");
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });
});
