vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { comments, deals, homes, memberships, notificationPreferences, notificationRuntime, participants, planEvents, planStepOrigins, searchChanges, steps } from "../../lib/db/schema";
import { readDigestCandidates } from "../../lib/notifications/digest-sources";
import { countDigestEvents } from "../../lib/notifications/digest";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { datedReminderFixture } from "./reminder-fixtures";
import { insertUser, resetApp } from "../helpers/db";

async function fixture() {
  await resetApp(); const f = await datedReminderFixture(1);
  await f.db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date() });
  await reconcileDigestAccess(f.owner.id, f.searchId);
  const [home] = await f.db.insert(homes).values({ searchId: f.searchId, savedByUserId: f.owner.id, source: "other", sourceUrl: "https://example.com/home", canonicalUrl: "https://example.com/home", addressLine: "PRIVATE-ADDRESS" }).returning();
  const [homeEvent] = await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.added", homeId: home.id, originId: home.id, captureGeneration: 1, occurredAt: new Date("2026-11-20T12:00:00Z") }).returning();
  const event = async (stepId = f.steps[0].id, at = "2026-11-20T12:00:00.123456Z") => (await f.db.insert(planEvents).values({ planId: f.plan.id, stepId, actorUserId: f.owner.id, actorRole: "buyer", event: "step.completed", payload: { contextKey: "household", semanticKey: "manual", fields: ["PRIVATE-payload-never-projected"] }, createdAt: sql`${at}::timestamptz` }).returning())[0];
  const feed = (actorId = f.owner.id) => f.db.transaction(tx => readDigestCandidates(tx, { actorId, searchId: f.searchId, from: "2026-11-16T11:45:00Z", to: "2026-11-23T11:45:00Z", mode: "feed", now: new Date("2026-11-23T12:00:00Z") }));
  return { ...f, home, homeEvent, event, feed };
}

describe("docs/specs/notifications.md — authorized digest source projection", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-01T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  it("family sees household changes but no Step events or private source content", async () => {
    const f = await fixture(); await f.event();
    await f.db.update(memberships).set({ role: "family" }).where(eq(memberships.userId, f.owner.id));
    const page = await f.feed();
    expect(page.events.map(e => e.eventId)).toEqual([f.homeEvent.id]);
    expect(JSON.stringify(page)).not.toContain("PRIVATE");
  });
  it("does not leak forged search IDs or a revoked membership", async () => {
    const f = await fixture(); await f.event(); const stranger = await insertUser("stranger@example.com");
    expect(await f.feed(stranger.id)).toMatchObject({ available: false, events: [] });
    await f.db.update(memberships).set({ removedAt: new Date("2026-11-21T12:00:00Z") }).where(eq(memberships.userId, f.owner.id));
    expect(await f.feed()).toMatchObject({ available: false, events: [] });
  });
  it("uses SQL precision for a later membership grant and labels a partial week", async () => {
    const f = await fixture();
    await f.db.execute(sql`update memberships set created_at='2026-11-20T12:00:00.123456Z' where user_id=${f.owner.id}`);
    await f.db.update(notificationPreferences).set({ digestAccessBaseline: null });
    const before = await f.event(f.steps[0].id, "2026-11-20T12:00:00.123455Z");
    const at = await f.event(f.steps[0].id, "2026-11-20T12:00:00.123456Z");
    const page = await f.feed();
    expect(page.events.map(e => e.eventId)).toEqual([at.id]); expect(page.events.map(e => e.eventId)).not.toContain(before.id);
    expect(page.partial).toBe(true);
    expect(page.coverageFrom).toBe("2026-11-20T12:00:00.123456Z");
    expect(page.reportingFrom).toBe("2026-11-01T12:00:00.000000Z");
  });
  it("excludes deleted comments, stale origins and terminated Deal work without changing the Plan", async () => {
    const f = await fixture(); await f.event();
    const [comment] = await f.db.insert(comments).values({ homeId: f.home.id, authorUserId: f.owner.id, authorRole: "buyer", body: "PRIVATE-COMMENT", deletedAt: new Date() }).returning();
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "comment.added", originId: comment.id, homeId: f.home.id, commentId: comment.id, captureGeneration: 1, occurredAt: new Date("2026-11-20T12:00:00Z") });
    await f.db.insert(planStepOrigins).values({ planId: f.plan.id, stepId: f.steps[0].id, contextKey: "household", semanticKey: "old", originKind: "national", phase: "pre_offer", inputHash: "a".repeat(64), generatedFields: { title: "Old", reason: "Old", domain: "general", ownerRole: "buyer", source: { kind: "manual", url: null, quote: null, locator: null, ruleId: null, ruleVersion: null }, fullText: "Old", inputReferences: [], asOf: "2026-11-01T12:00:00Z", asOfZone: "UTC", templateVerifiedOn: null, askRole: null, order: 1, requiredDocumentCode: null }, supersededAt: new Date() });
    const before = await f.db.select().from(steps);
    expect((await f.feed()).events.map(e => e.eventId)).toEqual([f.homeEvent.id]);
    expect(await f.db.select().from(steps)).toEqual(before);
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "terminated", effectiveOn: "2026-11-01", terminatedOn: "2026-11-19" }).returning();
    const [step] = await f.db.insert(steps).values({ planId: f.plan.id, dealId: deal.id, title: "Private", reason: "Private", domain: "general", ownerRole: "buyer", sourceKind: "manual" }).returning();
    const event = await f.event(step.id);
    expect((await f.feed()).events.map(e => e.eventId)).not.toContain(event.id);
  });
  it("Deal-only title sees only currently assigned visible Step events and no household changes", async () => {
    const f = await fixture(); const title = await insertUser("title@example.com");
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-11-01" }).returning();
    await f.db.insert(participants).values({ dealId: deal.id, userId: title.id, role: "title" });
    await f.db.update(steps).set({ dealId: deal.id, assignedUserId: title.id, ownerRole: "title" }).where(eq(steps.id, f.steps[0].id));
    await reconcileDigestAccess(title.id, f.searchId);
    const allowed = await f.event(); expect((await f.feed(title.id)).events.map(e => e.eventId)).toEqual([allowed.id]);
    await f.db.update(steps).set({ assignedUserId: null }).where(eq(steps.id, f.steps[0].id));
    expect((await f.feed(title.id)).events).toEqual([]);
  });
  it("lender financing visibility does not require personal assignment", async () => {
    const f = await fixture(); const lender = await insertUser("lender@example.com");
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-11-01" }).returning();
    await f.db.insert(participants).values({ dealId: deal.id, userId: lender.id, role: "lender" });
    await f.db.update(steps).set({ dealId: deal.id, domain: "financing", ownerRole: "buyer" }).where(eq(steps.id, f.steps[0].id));
    const event = await f.event(); expect((await f.feed(lender.id)).events.map(e => e.eventId)).toEqual([event.id]);
  });
  it("coalesces edits, assignment and status into one changed Step while retaining completion and date changes", async () => {
    const f = await fixture();
    await f.event();
    for (const event of ["step.edited", "step.assignment_changed", "step.started", "step.date_confirmed"] as const)
      await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.steps[0].id, actorUserId: f.owner.id, actorRole: "buyer", event,
        payload: { contextKey: "household", semanticKey: "manual", fields: ["title"] }, createdAt: new Date("2026-11-20T12:00:00Z") });
    const page = await f.feed();
    expect(page.events).toHaveLength(6);
    expect(countDigestEvents(page.events)).toEqual({ homes: 1, votes: 0, comments: 0, steps: 2, dates: 1, warnings: 0 });
  });
  it("capture-gap reads reject changed assignment event references and do not infer old O history", async () => {
    const f = await fixture(); const title = await insertUser("title-gap@example.com");
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-11-01" }).returning();
    await f.db.insert(participants).values({ dealId: deal.id, userId: title.id, role: "title" });
    await f.db.update(steps).set({ dealId: deal.id, assignedUserId: title.id, ownerRole: "title" }).where(eq(steps.id, f.steps[0].id));
    await reconcileDigestAccess(title.id, f.searchId); const event = await f.event();
    await f.db.update(notificationRuntime).set({ captureProtocol: null });
    expect((await f.feed(title.id)).events.map(e => e.eventId)).toEqual([event.id]);
    const [assignment] = await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: f.steps[0].id, actorUserId: f.owner.id, actorRole: "buyer", event: "step.assignment_changed", payload: { contextKey: "household", semanticKey: "manual", newAssignment: { userId: title.id, role: "title" } }, createdAt: new Date("2026-11-21T12:00:00Z") }).returning();
    const before = await f.db.select().from(notificationPreferences);
    expect(await f.feed(title.id)).toMatchObject({ available: false, events: [] });
    expect(await f.db.select().from(notificationPreferences)).toEqual(before);
    await f.db.update(notificationRuntime).set({ captureProtocol: 1 });
    expect(await f.feed(title.id)).toMatchObject({ available: true, events: [expect.objectContaining({ eventId: assignment.id })] });
  });
});
