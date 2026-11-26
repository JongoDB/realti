import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { deals, documentGrants, documents, homes, memberships, notificationDigestItems, notificationPreferences,
  notificationRuntime, participants, planEvents, plans, searchChanges, steps } from "../../lib/db/schema";
import * as view from "../../lib/notifications/digest-view";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

const now = new Date("2026-11-27T12:00:00Z"), eventAt = new Date("2026-11-26T12:00:00Z");
async function fixture(role = "buyer") {
  const db = getDb(), owner = await insertUser("digest-feed@example.com");
  const created = await createSearch(owner.id, "PRIVATE-SEARCH-CANARY"); if (!created.ok) throw new Error("fixture search failed");
  await db.update(memberships).set({ role, createdAt: new Date("2026-09-01Z") }).where(eq(memberships.searchId, created.searchId));
  await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_feed", generation: 1,
    captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-10-01Z"), digestFooterReady: false });
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, created.searchId));
  return { db, owner, searchId: created.searchId, plan };
}
async function homeChange(f: Awaited<ReturnType<typeof fixture>>, at = eventAt) {
  const id = crypto.randomUUID();
  const [home] = await f.db.insert(homes).values({ searchId: f.searchId, source: "other", canonicalUrl: `https://example.com/${id}`,
    sourceUrl: `https://example.com/${id}`, addressLine: "PRIVATE-ADDRESS-CANARY", savedByUserId: f.owner.id }).returning();
  const [event] = await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.updated", homeId: home.id,
    originId: crypto.randomUUID(), actorUserId: f.owner.id, captureGeneration: 1, occurredAt: at }).returning();
  return { home, event };
}

describe("docs/specs/notifications.md — authorized What's new projection", () => {
  beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); await resetApp(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("drains all source pages before showing five windows and complete counts while digest delivery is unavailable", async () => {
    const f = await fixture();
    const homeRows = await f.db.insert(homes).values(Array.from({ length: 120 }, () => { const id = crypto.randomUUID(); return {
      searchId: f.searchId, source: "other", sourceUrl: `https://example.com/${id}`, canonicalUrl: `https://example.com/${id}`, savedByUserId: f.owner.id,
    }; })).returning();
    await f.db.insert(searchChanges).values(homeRows.map(home => ({ searchId: f.searchId, kind: "home.updated", homeId: home.id,
      originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: eventAt })));
    const result = await view.getDigestView(f.owner.id, f.searchId, { now });
    expect(result?.service).toBe("unavailable"); expect(result?.digest).toBe(false);
    expect(result?.feed.status).toBe("ready"); expect(result?.feed.windows).toHaveLength(5);
    expect(result?.feed.windows[0]).toMatchObject({ current: true, start: "2026-11-23T11:45:00.000Z", end: now.toISOString(), counts: { homes: 120 } });
    expect(result?.feed.windows.at(-1)?.start).toBe("2026-10-26T11:45:00.000Z");
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
    expect((await f.db.select().from(notificationPreferences))[0]).toMatchObject({ digest: false, reminders: false, copies: false, revision: 0 });
  });

  it("coalesces internal vote identities without serializing event IDs, actor IDs, grouping keys or private source content", async () => {
    const f = await fixture(), { home, event } = await homeChange(f), subject = crypto.randomUUID();
    const votes = await f.db.insert(searchChanges).values(Array.from({ length: 3 }, () => ({ searchId: f.searchId, kind: "vote.changed",
      homeId: home.id, voteSubjectKey: subject, originId: crypto.randomUUID(), actorUserId: f.owner.id, captureGeneration: 1, occurredAt: eventAt }))).returning();
    const result = await view.getDigestView(f.owner.id, f.searchId, { now }), serialized = JSON.stringify(result);
    expect(result?.feed.windows[0].counts).toMatchObject({ homes: 1, votes: 1 });
    for (const secret of [f.owner.id, f.owner.email, event.id, ...votes.map(row => row.id), subject, "PRIVATE-ADDRESS-CANARY", "PRIVATE-SEARCH-CANARY"])
      expect(serialized).not.toContain(secret);
    for (const key of ["groupKey", "eventId", "actorUserId", "scopeKey", "accessEpoch", "participantId"])
      expect(serialized).not.toContain(`"${key}"`);
    expect(result?.feed.windows[0].entries.some(entry => entry.href === `/s/${f.searchId}/homes/${home.id}`)).toBe(true);
  });

  it("marks access-truncated earlier windows partial and does not claim complete history before the grant", async () => {
    const f = await fixture();
    await f.db.update(notificationRuntime).set({ captureStartedAt: new Date("2026-11-01T00:00:00Z") }).where(eq(notificationRuntime.id, 1));
    await f.db.update(memberships).set({ createdAt: new Date("2026-11-20T00:00:00.123Z") }).where(eq(memberships.searchId, f.searchId));
    await homeChange(f, new Date("2026-11-21T12:00:00Z"));
    const result = await view.getDigestView(f.owner.id, f.searchId, { now });
    expect(result?.feed.windows[0]).toMatchObject({ partial: false });
    expect(result?.feed.windows[1]).toMatchObject({ start: "2026-11-16T11:45:00.000Z", partial: true, counts: { homes: 1 } });
    expect(result?.feed.windows[2].partial).toBe(true);
  });

  it("keeps retained authorized updates readable after capture is disabled without consuming them", async () => {
    const f = await fixture(); await homeChange(f);
    expect((await view.getDigestView(f.owner.id, f.searchId, { now }))?.feed.windows[0].counts.homes).toBe(1);
    await f.db.update(notificationRuntime).set({ captureProtocol: null }).where(eq(notificationRuntime.id, 1));
    const result = await view.getDigestView(f.owner.id, f.searchId, { now });
    expect(result?.service).toBe("unavailable"); expect(result?.feed.status).toBe("ready");
    expect(result?.feed.windows[0].counts.homes).toBe(1);
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
  });

  it("reports missing capture separately from an empty known period and keeps preference controls available", async () => {
    const f = await fixture();
    await f.db.update(notificationRuntime).set({ captureProtocol: null, captureGeneration: null, captureStartedAt: null }).where(eq(notificationRuntime.id, 1));
    const result = await view.getDigestView(f.owner.id, f.searchId, { now });
    expect(result).not.toBeNull(); expect(result?.coverage).toBe("not_on_file");
    expect(result?.feed.status).toBe("unavailable"); expect(result?.feed.windows).toEqual([]);
  });

  it("shows the known restart gap without inventing earlier coverage", async () => {
    const f = await fixture();
    await f.db.update(notificationRuntime).set({ captureGeneration: 2, captureStartedAt: new Date("2026-11-26T00:00Z") }).where(eq(notificationRuntime.id, 1));
    expect((await view.getDigestView(f.owner.id, f.searchId, { now }))?.coverage).toBe("gap");
  });

  it("does not hide an interrupted scan as no changes or present incomplete window counts", async () => {
    const f = await fixture(); await homeChange(f);
    const result = await view.getDigestView(f.owner.id, f.searchId, { now, continueScan: () => false });
    expect(result?.feed).toEqual({ status: "error", windows: [] });
    expect(result?.reminder.searchId).toBe(f.searchId);
  });

  it("reauthorizes removed and forged searches without exposing references or renewing digest consent", async () => {
    const f = await fixture(); await homeChange(f);
    const stranger = await insertUser("feed-stranger@example.com");
    expect(await view.getDigestView(stranger.id, f.searchId, { now })).toBeNull();
    expect(await view.getDigestView(f.owner.id, crypto.randomUUID(), { now })).toBeNull();
    await f.db.update(memberships).set({ removedAt: now }).where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.owner.id)));
    expect(await view.getDigestView(f.owner.id, f.searchId, { now })).toBeNull();
  });

  it("never returns Step rows or counts for family even beside a visible home change", async () => {
    const f = await fixture("family"); await homeChange(f);
    const [step] = await f.db.insert(steps).values({ planId: f.plan.id, title: "PRIVATE-FAMILY-STEP-CANARY", reason: "Hidden", ownerRole: "buyer", domain: "general", sourceKind: "manual" }).returning();
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "step.created", stepId: step.id, originId: step.id, captureGeneration: 1, occurredAt: eventAt });
    const result = await view.getDigestView(f.owner.id, f.searchId, { now });
    expect(result?.feed.windows[0].counts).toMatchObject({ homes: 1, steps: 0 });
    expect(JSON.stringify(result)).not.toContain(step.id); expect(JSON.stringify(result)).not.toContain("PRIVATE-FAMILY-STEP-CANARY");
  });

  it.each(["lender", "title", "attorney", "inspector", "insurance"])("projects %s Deal-only work read-only and gates document title and quote before serializing", async role => {
    const f = await fixture(), person = await insertUser(`feed-${role}@example.com`);
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, status: "under_contract", effectiveOn: "2026-11-01", createdByUserId: f.owner.id,
      homeSnapshot: { addressLine: null, city: null, state: null, zip: null } }).returning();
    const [participant] = await f.db.insert(participants).values({ dealId: deal.id, userId: person.id, role, createdAt: new Date("2026-10-01Z") }).returning();
    const [document] = await f.db.insert(documents).values({ planId: f.plan.id, dealId: deal.id, uploadedByUserId: f.owner.id,
      type: "loan_estimate", title: "PRIVATE-DOCUMENT-TITLE-CANARY" }).returning();
    const [step] = await f.db.insert(steps).values({ planId: f.plan.id, dealId: deal.id, title: "Review financing date", reason: "PRIVATE-HOUSEHOLD-REASON",
      domain: role === "lender" ? "financing" : "general", ownerRole: role, assignedUserId: person.id, sourceKind: "document", sourceDocumentId: document.id, sourceQuote: "PRIVATE-DOCUMENT-QUOTE-CANARY" }).returning();
    await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: step.id, event: "step.assignment_changed", actorRole: "buyer", actorUserId: f.owner.id, createdAt: new Date("2026-10-02Z"), payload: { contextKey: `deal:${deal.id}`, semanticKey: "manual", newAssignment: { userId: person.id, role } } });
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "step.created", stepId: step.id, originId: step.id, captureGeneration: 1, occurredAt: eventAt });
    let result = await view.getDigestView(person.id, f.searchId, { now });
    expect(result?.reminder.label).toBe("Deal updates"); expect(result?.feed.windows[0].counts.steps).toBe(1);
    let serialized = JSON.stringify(result);
    for (const secret of ["PRIVATE-SEARCH-CANARY", "PRIVATE-HOUSEHOLD-REASON", "PRIVATE-DOCUMENT-TITLE-CANARY", "PRIVATE-DOCUMENT-QUOTE-CANARY", participant.id, f.owner.id]) expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain("/s/"); expect(serialized).toContain("Review financing date");
    await f.db.insert(documentGrants).values({ documentId: document.id, participantId: participant.id, grantedByUserId: f.owner.id });
    result = await view.getDigestView(person.id, f.searchId, { now }); serialized = JSON.stringify(result);
    expect(serialized).toContain("PRIVATE-DOCUMENT-TITLE-CANARY"); expect(serialized).toContain("PRIVATE-DOCUMENT-QUOTE-CANARY");
    expect(serialized).not.toContain("PRIVATE-HOUSEHOLD-REASON");
    expect(result?.feed.windows[0].entries[0].detail?.source.asOf).toBeNull();
    const stranger = await insertUser(`stranger-${role}@example.com`);
    await f.db.transaction(async tx => {
      expect(await view.readDigestStepDetail(tx, stranger.id, f.searchId, step.id, now)).toBeNull();
      expect(await view.readDigestStepDetail(tx, person.id, crypto.randomUUID(), step.id, now)).toBeNull();
    });
    await f.db.update(participants).set({ removedAt: now }).where(eq(participants.id, participant.id));
    await f.db.transaction(async tx => expect(await view.readDigestStepDetail(tx, person.id, f.searchId, step.id, now)).toBeNull());
  });
});
