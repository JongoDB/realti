vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { homes, memberships, notificationDeliveries, notificationDigestItems, notificationOpportunities, notificationPreferences, notificationRuntime, searchChanges } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { savePreferences } from "../../lib/notifications/preferences";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { readDigestCandidates, type DigestSourceRef } from "../../lib/notifications/digest-sources";
import { attachDigestSelection, countDigestEvents, evaluateDigest, markDigestItemsAttempted, prepareDigestSelection, releaseUnusedDigestItems, settleDigestItems } from "../../lib/notifications/digest";
import { digestEventWindowEnd, digestWindow, DigestScanInterrupted } from "../../lib/notifications/digest-window";
import { insertUser, resetApp } from "../helpers/db";

async function fixture() {
  const { db } = await resetApp();
  const owner = await insertUser("selection@example.com");
  const search = await createSearch(owner.id, "PRIVATE-NAME");
  if (!search.ok) throw new Error("search fixture");
  await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date() });
  await savePreferences(owner.id, search.searchId, { reminders: false, digest: true, copies: false });
  await reconcileDigestAccess(owner.id, search.searchId);
  const [pref] = await db.select().from(notificationPreferences);
  const [home] = await db.insert(homes).values({ searchId: search.searchId, savedByUserId: owner.id, source: "other", sourceUrl: "https://example.com/a", canonicalUrl: "https://example.com/a", addressLine: "PRIVATE-ADDRESS" }).returning();
  const add = async (at = "2026-11-20T12:00:00.000001Z") => (await db.insert(searchChanges).values({ searchId: search.searchId, kind: "home.updated", homeId: home.id, originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: sql`${at}::timestamptz` }).returning())[0];
  let now = new Date("2026-11-23T12:00:00Z");
  const prepare = () => db.transaction(tx => prepareDigestSelection(tx, { preferenceId: pref.id, batchOn: now.toISOString().slice(0, 10), now }));
  const feed = () => db.transaction(tx => readDigestCandidates(tx, { actorId: owner.id, searchId: search.searchId, from: "2026-11-01T00:00:00Z", to: "2026-11-23T11:45:00Z", mode: "feed", now }));
  const attach = () => db.transaction(async tx => {
    const prepared = await prepareDigestSelection(tx, { preferenceId: pref.id, batchOn: now.toISOString().slice(0, 10), now });
    if (prepared.kind !== "ready") throw new Error(`expected ready: ${prepared.kind}`);
    const [envelope] = await tx.insert(notificationDeliveries).values({ searchId: search.searchId, userId: owner.id, batchOn: now.toISOString().slice(0, 10), digest: true, expiresAt: new Date(prepared.window.expiresAt) }).returning();
    await attachDigestSelection(tx, { prepared, envelopeId: envelope.id });
    return { envelope, prepared, opportunity: (await tx.select().from(notificationOpportunities).where(eq(notificationOpportunities.envelopeId, envelope.id)))[0] };
  });
  return { db, owner, pref, home, searchId: search.searchId, add, prepare, feed, attach, advance: (at: string) => { now = new Date(at); vi.setSystemTime(now); } };
}

describe("docs/specs/notifications.md — digest windows, selection and consumption", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-01T12:00:00Z")); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Approved synthetic address"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("uses Monday 11:45 UTC half-open boundaries across daylight savings", () => {
    expect(digestWindow("2026-11-02T11:44:59.999999Z").end).toBe("2026-10-26T11:45:00.000Z");
    expect(digestWindow("2026-11-02T11:45:00Z")).toEqual({ start: "2026-10-26T11:45:00.000Z", end: "2026-11-02T11:45:00.000Z", expiresAt: "2026-11-09T11:45:00.000Z", retentionFrom: "2026-10-05T11:45:00.000Z" });
    expect(digestEventWindowEnd("2026-11-02T11:45:00Z")).toBe("2026-11-09T11:45:00.000Z");
  });
  it("coalesces within each original week and keeps completion separate from other Step and date changes", () => {
    const ref = (at: string, category: DigestSourceRef["category"], groupKey: string): DigestSourceRef => ({ source: "search_changes", eventId: crypto.randomUUID(), occurredAt: at, category, groupKey, homeId: null, stepId: null, commentId: null, warningKind: null, facet: null, scopeKey: "proof" });
    const events = [ref("2026-11-19T12:00:00Z", "homes", "a"), ref("2026-11-20T12:00:00Z", "homes", "a"), ref("2026-11-12T12:00:00Z", "homes", "a"), ...["changes", "changes", "changes", "completion"].map(group => ref("2026-11-20T12:00:00Z", "steps", `step:${group}`)), ref("2026-11-20T12:00:00Z", "dates", "step")];
    expect(countDigestEvents(events)).toEqual({ homes: 2, votes: 0, comments: 0, steps: 2, dates: 1, warnings: 0 });
  });
  it("rejects invalid postal configuration without sealing the weekly opportunity", async () => {
    const f = await fixture(); await f.add();
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "bad\naddress");
    expect(await f.prepare()).toEqual({ kind: "disabled" });
    expect(await f.db.select().from(notificationOpportunities)).toHaveLength(0);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Approved synthetic address");
    expect(await f.prepare()).toMatchObject({ kind: "ready" });
  });
  it("retains feed history with capture off without writing baseline or consent", async () => {
    const f = await fixture(); const event = await f.add();
    await f.db.update(notificationRuntime).set({ captureProtocol: null });
    await f.db.update(notificationPreferences).set({ digest: false });
    const before = await f.db.select().from(notificationPreferences);
    expect(await f.feed()).toMatchObject({ available: true, events: [expect.objectContaining({ eventId: event.id })] });
    expect(await f.db.select().from(notificationPreferences)).toEqual(before);
    expect(await f.prepare()).toEqual({ kind: "disabled" });
  });
  it("does not infer a renewed membership or role grant while capture is off", async () => {
    const f = await fixture(); await f.add();
    await f.db.update(notificationRuntime).set({ captureProtocol: null });
    await f.db.update(memberships).set({ role: "family" }).where(eq(memberships.userId, f.owner.id));
    expect(await f.feed()).toMatchObject({ available: false, events: [] });
  });
  it("does not infer a missing or obsolete-generation baseline during a capture gap", async () => {
    const f = await fixture(); await f.add();
    await f.db.update(notificationRuntime).set({ captureProtocol: null, captureGeneration: 2 });
    expect(await f.feed()).toMatchObject({ available: false, events: [] });
  });
  it("fingerprints continuous grants rather than mutable observation metadata", async () => {
    const f = await fixture(); await f.add(); const selected = await f.attach();
    const [p] = await f.db.select().from(notificationPreferences);
    const baseline = structuredClone(p.digestAccessBaseline!);
    baseline.membership!.basis = "observed"; baseline.observedAt = "2026-11-22T12:00:00.000001Z";
    await f.db.update(notificationPreferences).set({ digestAccessBaseline: baseline });
    const result = await f.db.transaction(tx => evaluateDigest(tx, selected.opportunity, new Date("2026-11-23T12:01:00Z")));
    expect(result?.fingerprint).toBe(selected.prepared.fingerprint);
  });
  it("keeps all contributing keys while coalescing counts and paginates the whole group", async () => {
    const f = await fixture();
    for (let i = 0; i < 103; i++) await f.add();
    const { prepared } = await f.attach();
    expect(prepared.digestCounts.homes).toBe(1);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(103);
  });
  it("labels only a partial first window, then a fully covered week after the same grant", async () => {
    const f = await fixture();
    await f.db.execute(sql`update memberships set created_at='2026-11-20T12:00:00.123456Z' where user_id=${f.owner.id}`);
    await f.db.update(notificationPreferences).set({ digestAccessBaseline: null });
    await f.add("2026-11-21T12:00:00.000001Z");
    expect(await f.prepare()).toMatchObject({ kind: "ready", partial: true, digestCounts: { homes: 1 } });
    f.advance("2026-11-30T12:00:00Z");
    await f.add("2026-11-24T12:00:00.000001Z");
    expect(await f.prepare()).toMatchObject({ kind: "ready", partial: false, digestCounts: { homes: 2 }, earlierCounts: { homes: 1 } });
  });
  it("interrupts a scan without claiming keys or sealing an incomplete empty week", async () => {
    const f = await fixture(); await f.add();
    await expect(f.db.transaction(tx => prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now: new Date("2026-11-23T12:00:00Z"), continueScan: () => false }))).rejects.toBeInstanceOf(DigestScanInterrupted);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
    expect(await f.db.select().from(notificationOpportunities)).toHaveLength(0);
  });
  it("rolls the whole queue transaction back when attachment exceeds its cooperative budget", async () => {
    const f = await fixture();
    for (let index = 0; index < 101; index++) await f.add();
    await expect(f.db.transaction(async tx => {
      const prepared = await prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now: new Date("2026-11-23T12:00:00Z") });
      if (prepared.kind !== "ready") throw new Error("expected ready");
      const [env] = await tx.insert(notificationDeliveries).values({ searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-23", digest: true, expiresAt: new Date(prepared.window.expiresAt) }).returning();
      let checkpoints = 0;
      await attachDigestSelection(tx, { prepared, envelopeId: env.id, continueScan: () => ++checkpoints < 3 });
    })).rejects.toBeInstanceOf(DigestScanInterrupted);
    expect(await f.db.select().from(notificationOpportunities)).toHaveLength(0);
    expect(await f.db.select().from(notificationDeliveries)).toHaveLength(0);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
  });
  it("retained-source fingerprints ignore observation timestamps and attribution basis", async () => {
    const f = await fixture(); await f.add();
    await f.db.update(notificationRuntime).set({ captureProtocol: null });
    const first = await f.feed(); expect(first.events).toHaveLength(1);
    const [p] = await f.db.select().from(notificationPreferences);
    const baseline = structuredClone(p.digestAccessBaseline!); baseline.membership!.basis = "observed"; baseline.observedAt = "2026-11-23T12:00:00.000001Z";
    await f.db.update(notificationPreferences).set({ digestAccessBaseline: baseline });
    expect((await f.feed()).events).toEqual(first.events);
  });
  it("moves an unfrozen selection to the next daily batch with exactly its original keys", async () => {
    const f = await fixture(); const event = await f.add(); const original = await f.attach();
    await f.add("2026-11-21T12:00:00Z"); f.advance("2026-11-24T12:00:00Z");
    expect(await f.prepare()).toMatchObject({ kind: "ready", replacingEnvelopeId: original.envelope.id, events: [expect.objectContaining({ eventId: event.id })] });
    const moved = await f.attach();
    expect(moved.prepared.fingerprint).toBe(original.prepared.fingerprint);
    expect(await f.db.select().from(notificationDigestItems)).toEqual([expect.objectContaining({ eventId: event.id, envelopeId: moved.envelope.id })]);
    expect((await f.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, original.envelope.id)))[0].state).toBe("skipped");
  });
  it("never moves a budget-frozen selection with signing fields and no first attempt", async () => {
    const f = await fixture(); await f.add(); const selected = await f.attach();
    await f.db.update(notificationDeliveries).set({ signingIssuedAt: new Date("2026-11-23T12:00:00Z") }).where(eq(notificationDeliveries.id, selected.envelope.id));
    f.advance("2026-11-24T12:00:00Z");
    expect(await f.prepare()).toEqual({ kind: "closed" });
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(1);
  });
  it("releases unused cancellation keys but seals this week until the next sweep", async () => {
    const f = await fixture(); await f.add(); const selected = await f.attach();
    expect(await f.db.transaction(tx => releaseUnusedDigestItems(tx, selected.envelope.id))).toBe(1);
    expect(await f.prepare()).toEqual({ kind: "closed" });
    f.advance("2026-11-30T12:00:00Z");
    expect(await f.prepare()).toMatchObject({ kind: "ready", earlierCounts: { homes: 1 } });
  });
  it.each(["accepted", "delivered", "unknown"])("keeps %s handoff keys consumed even without an old ledger row", async state => {
    const f = await fixture(); await f.add(); const selected = await f.attach();
    await f.db.transaction(async tx => { await markDigestItemsAttempted(tx, selected.envelope.id, "2026-11-23T12:00:00Z"); await settleDigestItems(tx, selected.envelope.id, state, "2026-11-23T12:00:01Z"); });
    expect((await f.db.select().from(notificationDigestItems))[0]).toMatchObject({ outcome: state, attemptedAt: new Date("2026-11-23T12:00:00Z") });
    expect(await f.db.transaction(tx => releaseUnusedDigestItems(tx, selected.envelope.id))).toBe(0);
  });
  it.each([{ at: "2026-11-23T12:00:01Z", remaining: 0 }, { at: "2026-12-25T12:00:00Z", remaining: 1 }])("releases only recent unused local-configuration reservations: $at", async ({ at, remaining }) => {
    const f = await fixture(); await f.add(); const selected = await f.attach();
    await f.db.update(notificationDeliveries).set({ firstAttemptAt: new Date("2026-11-23T12:00:00Z") }).where(eq(notificationDeliveries.id, selected.envelope.id));
    await f.db.transaction(async tx => { await markDigestItemsAttempted(tx, selected.envelope.id, "2026-11-23T12:00:00Z"); await settleDigestItems(tx, selected.envelope.id, "failed", at); });
    const rows = await f.db.select().from(notificationDigestItems);
    expect(rows).toHaveLength(remaining);
    if (remaining) expect(rows[0].outcome).toBe("failed");
  });
});
