import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as readPlan } from "../../app/api/v1/searches/[searchId]/plan/route";
import { GET as readStep } from "../../app/api/v1/searches/[searchId]/plan/steps/[stepId]/route";
import { GET as readDate } from "../../app/api/v1/searches/[searchId]/plan/steps/[stepId]/date-confirmation/route";
import { requirePlanAccess } from "../../lib/authz";
import { homes, participants, plans, steps } from "../../lib/db/schema";
import { closeDeal, createDeal } from "../../lib/deals/commands";
import { createStep } from "../../lib/steps/commands";
import { captureLogStreams } from "../helpers/log-streams";
import { nextNodeRequest } from "../helpers/next-node-request";
import { apiFixture } from "./fixtures";
import { planDatedFixture } from "./plan-dated-fixture";
import { writeLedger } from "./plan-ledger";

type Fixture = Awaited<ReturnType<typeof planDatedFixture>>;
function request(f: Fixture, surface: "plan" | "step" | "date", role: "buyer" | "partner", prefetch = false) {
  const path = `/api/v1/searches/${f.searchId}/plan${surface === "plan" ? "" : `/steps/${f.stepId}`}${surface === "date" ? `/date-confirmation?expectedVersion=${encodeURIComponent(f.expectedVersion)}` : ""}`;
  return nextNodeRequest(new Request(`http://localhost:3000${path}`, { headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors[role].cookie,
    ...(prefetch ? { purpose: "prefetch", "next-router-prefetch": "1" } : {}) } }));
}
const context = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId, stepId: f.stepId }) });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("docs/specs/native-apps.md 99d: whole-row ledger for real passive Plan HTTP reads", () => {
  it("detects same-count home edits instead of overlooking an omitted table", async () => {
    const f = await apiFixture();
    const before = await writeLedger(f.db);
    await f.db.update(homes).set({ beds: 7 }).where(eq(homes.id, f.homeId));
    const after = await writeLedger(f.db);
    expect(after.homes, "the ledger observes actual home-row changes").not.toEqual(before.homes);
    expect(after.homes).toHaveLength(before.homes.length);
  });

  it("includes actual imported check/audit rows and all runtime/mail tables", async () => {
    const f = await planDatedFixture();
    const ledger = await writeLedger(f.db);
    expect(ledger.rule_checks, "real matching evidence checks belong in the write ledger").toEqual(expect.arrayContaining([expect.objectContaining({ rule_id: f.ruleId, result: "pass" })]));
    for (const table of ["searches", "homes", "rule_review_items", "rule_status_events", "rule_status_projection", "rule_corrections", "notification_runtime",
      "notification_users", "notification_preferences", "notification_digest_items", "search_changes", "mail_attempts", "mail_suppressions", "mail_webhook_receipts"]) {
      expect(ledger[table], table).toBeInstanceOf(Array);
    }
  });

  it("keeps all three authenticated HTTP GETs and prefetches passive while actually reading confirmed-date reminders", async () => {
    const f = await planDatedFixture();
    const before = await writeLedger(f.db);
    const logs = captureLogStreams();
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("passive_http_outbound_forbidden"));
    try {
      for (const role of ["buyer", "partner"] as const) for (const prefetch of [false, true]) {
        const root = await readPlan(request(f, "plan", role, prefetch), context(f));
        expect(root.status).toBe(200);
        expect(await root.json()).toMatchObject({ ok: true, data: { mode: "stored" } });
        const detail = await readStep(request(f, "step", role, prefetch), context(f));
        expect(detail.status).toBe(200);
        expect(await detail.json()).toMatchObject({ ok: true, data: { row: { id: f.stepId, date: { kind: "confirmed", on: "2026-11-07" } },
          reminder: { reminders: false, service: "unavailable", outcome: "none", href: `/notifications?searchId=${f.searchId}` } } });
        const date = await readDate(request(f, "date", role, prefetch), context(f));
        expect(date.status).toBe(200);
        expect(await date.json()).toMatchObject({ ok: true, data: { stepId: f.stepId, eligible: true, expectedVersion: f.expectedVersion, date: { on: "2026-11-07" } } });
      }
      expect(await writeLedger(f.db)).toEqual(before);
      expect(logs.lines()).toEqual([]);
      expect(logs.stdout).not.toHaveBeenCalled();
      expect(logs.stderr).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally { logs.restore(); }
  });

  it("leaves stale closed-Deal participation and assignment untouched through HTTP, while the real repair path detects it", async () => {
    const f = await planDatedFixture();
    const deal = await createDeal(f.actors.buyer.userId, f.searchId, { homeId: f.homeId, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const assigned = await createStep(f.actors.buyer.userId, f.searchId, { dealId: deal.dealId, title: "Agent follow-up", reason: "Review", ownerRole: "agent", assignedUserId: f.actors.realtor.userId, domain: "general" });
    if (!assigned.ok) throw new Error(assigned.code);
    expect(await closeDeal(f.actors.buyer.userId, f.searchId, deal.dealId, "2026-11-02")).toMatchObject({ ok: true });
    await f.db.update(participants).set({ legacyInviteEpoch: crypto.randomUUID() }).where(eq(participants.dealId, deal.dealId));
    const before = await writeLedger(f.db);
    const logs = captureLogStreams();
    try {
      for (let i = 0; i < 2; i++) {
        expect((await readPlan(request(f, "plan", "buyer", i === 1), context(f))).status).toBe(200);
        const detail = await readStep(request(f, "step", "buyer", i === 1), context(f));
        expect(detail.status).toBe(200);
        expect(await detail.json()).toMatchObject({ data: { reminder: expect.any(Object) } });
        expect((await readDate(request(f, "date", "buyer", i === 1), context(f))).status).toBe(200);
      }
      expect(await writeLedger(f.db)).toEqual(before);
      expect(logs.lines()).toEqual([]);
    } finally { logs.restore(); }
    expect((await f.db.select().from(participants).where(eq(participants.dealId, deal.dealId)))[0].removedAt).toBeNull();
    expect((await f.db.select().from(steps).where(eq(steps.id, assigned.stepId)))[0].assignedUserId).toBe(f.actors.realtor.userId);
    // Calibration uses the actual unmodified repair path after the HTTP proof.
    // If the participant were not stale, this control could not detect a write.
    expect(await requirePlanAccess(f.actors.buyer.userId, f.searchId)).toMatchObject({ ok: true });
    expect(await writeLedger(f.db)).not.toEqual(before);
    expect((await f.db.select().from(participants).where(eq(participants.dealId, deal.dealId)))[0].removedAt).toBeInstanceOf(Date);
    expect((await f.db.select().from(steps).where(eq(steps.id, assigned.stepId)))[0].assignedUserId).toBeNull();
  });

  it("does not provision a legacy Plan during repeated root GETs or denied Step/date GETs", async () => {
    const f = await planDatedFixture();
    await f.db.delete(plans).where(eq(plans.id, f.planId));
    const before = await writeLedger(f.db), logs = captureLogStreams();
    try {
      for (let i = 0; i < 2; i++) {
        const root = await readPlan(request(f, "plan", "buyer", i === 1), context(f));
        expect(root.status).toBe(200);
        expect(await root.json()).toMatchObject({ data: { mode: "preview" } });
        expect((await readStep(request(f, "step", "buyer", i === 1), context(f))).status).toBe(404);
        expect((await readDate(request(f, "date", "buyer", i === 1), context(f))).status).toBe(404);
      }
      expect(await writeLedger(f.db)).toEqual(before);
      expect(logs.lines()).toEqual([]);
    } finally { logs.restore(); }
  });
});
