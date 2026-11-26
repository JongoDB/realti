vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { comments, homes, memberships, notificationDeliveries, notificationDigestItems, notificationOpportunities, notificationPreferences, notificationRuntime, searchChanges } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { savePreferences } from "../../lib/notifications/preferences";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { readDigestCandidates } from "../../lib/notifications/digest-sources";
import * as digest from "../../lib/notifications/digest";
import { insertUser, resetApp } from "../helpers/db";

const now = new Date("2026-11-23T12:00:00Z");
async function fixture(attach = true) {
  const { db } = await resetApp(), owner = await insertUser("refresh@example.com");
  const created = await createSearch(owner.id, "PRIVATE-SEARCH"); if (!created.ok) throw new Error("fixture");
  const searchId = created.searchId;
  await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date() });
  await savePreferences(owner.id, searchId, { reminders: false, digest: true, copies: false });
  await reconcileDigestAccess(owner.id, searchId);
  const [pref] = await db.select().from(notificationPreferences);
  const [home] = await db.insert(homes).values({ searchId, savedByUserId: owner.id, source: "other", sourceUrl: "https://example.com/home", canonicalUrl: "https://example.com/home" }).returning();
  const [comment] = await db.insert(comments).values({ homeId: home.id, authorUserId: owner.id, authorRole: "buyer", body: "PRIVATE-COMMENT" }).returning();
  const [homeEvent, commentEvent] = await db.insert(searchChanges).values([
    { searchId, kind: "home.added", homeId: home.id, originId: home.id, captureGeneration: 1, occurredAt: new Date("2026-11-20T12:00:00Z") },
    { searchId, kind: "comment.added", homeId: home.id, commentId: comment.id, originId: comment.id, captureGeneration: 1, occurredAt: new Date("2026-11-20T12:00:01Z") },
  ]).returning();
  vi.setSystemTime(now);
  const prepared = await db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: pref.id, batchOn: "2026-11-23", now }));
  if (prepared.kind !== "ready") throw new Error("expected ready");
  if (attach) await db.transaction(async tx => {
    const [envelope] = await tx.insert(notificationDeliveries).values({ searchId, userId: owner.id, batchOn: "2026-11-23", digest: true, expiresAt: new Date(prepared.window.expiresAt) }).returning();
    await digest.attachDigestSelection(tx, { prepared, envelopeId: envelope.id });
  });
  const [opportunity] = await db.select().from(notificationOpportunities);
  return { db, owner, searchId, pref, home, comment, homeEvent, commentEvent, prepared, opportunity };
}

describe("docs/specs/notifications.md — unattempted digest recount and bounded revalidation", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-01T12:00:00Z")); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Approved synthetic address"); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("recounts the visible selected subset before signing and releases only hidden keys", async () => {
    const f = await fixture();
    await f.db.update(comments).set({ deletedAt: now }).where(eq(comments.id, f.comment.id));
    const [late] = await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.updated", homeId: f.home.id, originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: new Date("2026-11-21T12:00:00Z") }).returning();
    const result = await f.db.transaction(tx => digest.refreshUnattemptedDigest(tx, f.opportunity, now));
    expect(result).toMatchObject({ digestCounts: { homes: 1, comments: 0 } });
    expect(result?.fingerprint).not.toBe(f.prepared.fingerprint);
    expect(await f.db.select().from(notificationDigestItems)).toEqual([expect.objectContaining({ eventId: f.homeEvent.id, attemptedAt: null })]);
    expect((await f.db.select().from(notificationDigestItems)).some(row => row.eventId === late.id)).toBe(false);
    const [opportunity] = await f.db.select().from(notificationOpportunities);
    expect(opportunity).toMatchObject({ fingerprint: result?.fingerprint, state: "selected", envelopeId: f.opportunity.envelopeId });
    expect(await f.db.transaction(tx => digest.evaluateDigest(tx, opportunity, now))).toEqual(result);
  });
  it("seals an unattempted weekly selection when no selected resource is still visible", async () => {
    const f = await fixture(); await f.db.delete(homes).where(eq(homes.id, f.home.id));
    expect(await f.db.transaction(tx => digest.refreshUnattemptedDigest(tx, f.opportunity, now))).toBeNull();
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
    expect((await f.db.select().from(notificationOpportunities))[0]).toMatchObject({ state: "skipped", envelopeId: null });
  });
  it("keeps signing-frozen selections intact and lets strict evaluation reject the whole payload", async () => {
    const f = await fixture();
    await f.db.update(notificationDeliveries).set({ signingIssuedAt: now }).where(eq(notificationDeliveries.id, f.opportunity.envelopeId!));
    await f.db.update(comments).set({ deletedAt: now }).where(eq(comments.id, f.comment.id));
    const before = await f.db.select().from(notificationDigestItems), opportunities = await f.db.select().from(notificationOpportunities);
    expect(await f.db.transaction(tx => digest.refreshUnattemptedDigest(tx, f.opportunity, now))).toBeNull();
    expect(await f.db.select().from(notificationDigestItems)).toEqual(before);
    expect(await f.db.select().from(notificationOpportunities)).toEqual(opportunities);
  });
  it("does not recount through a revoked grant", async () => {
    const f = await fixture(); await f.db.update(memberships).set({ removedAt: now }).where(eq(memberships.userId, f.owner.id));
    expect(await f.db.transaction(tx => digest.refreshUnattemptedDigest(tx, f.opportunity, now))).toBeNull();
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
  });
  it("revalidates only previously prepared refs and never admits a later arrival", async () => {
    const f = await fixture(false);
    await f.db.update(comments).set({ deletedAt: now }).where(eq(comments.id, f.comment.id));
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.updated", homeId: f.home.id, originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: new Date("2026-11-21T12:00:00Z") });
    const result = await f.db.transaction(tx => digest.revalidatePreparedDigest(tx, f.prepared, now));
    expect(result).toMatchObject({ kind: "ready", events: [expect.objectContaining({ eventId: f.homeEvent.id })], digestCounts: { homes: 1, comments: 0 } });
    expect(await f.db.select().from(notificationDeliveries)).toEqual([]);
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
  });
  it("supports a repeatable-read source scan without writing the pre-reconciled baseline", async () => {
    const f = await fixture(false);
    await f.db.execute(sql`create function test_digest_readonly_baseline() returns trigger language plpgsql as $$ begin raise exception 'baseline_write_disallowed'; end $$`);
    await f.db.execute(sql`create trigger test_digest_readonly_baseline before insert or update on notification_preferences for each row execute function test_digest_readonly_baseline()`);
    try {
      const result = await f.db.transaction(tx => readDigestCandidates(tx, { actorId: f.owner.id, searchId: f.searchId, from: "2026-11-16T11:45:00Z", to: "2026-11-23T11:45:00Z", mode: "feed", now, readOnlyBaseline: true }), { isolationLevel: "repeatable read" });
      expect(result.events).toHaveLength(2);
    } finally {
      await f.db.execute(sql`drop trigger test_digest_readonly_baseline on notification_preferences`);
      await f.db.execute(sql`drop function test_digest_readonly_baseline()`);
    }
  });
  it("does not hold Plan or recipient row locks across a read-only candidate scan", async () => {
    const f = await fixture(false);
    const { page, queries } = await f.db.transaction(async tx => {
      const client = (tx as unknown as { session: { client: { query: (text: string, ...args: unknown[]) => Promise<unknown> } } }).session.client;
      const query = vi.spyOn(client, "query");
      try {
        const page = await readDigestCandidates(tx, { actorId: f.owner.id, searchId: f.searchId, from: "2026-11-16T11:45:00Z", to: "2026-11-23T11:45:00Z", mode: "mail", now, readOnlyBaseline: true });
        return { page, queries: query.mock.calls.map(args => args[0]) };
      } finally { query.mockRestore(); }
    });
    expect(page.events).toHaveLength(2);
    expect(queries.some(text => /notification_preferences/.test(text))).toBe(true);
    const locks = queries.filter(text => /\bfor\s+(?:no\s+key\s+update|key\s+share|update|share)\b/i.test(text)
      && /\b(?:plans|notification_users)\b/i.test(text));
    expect(locks).toEqual([]);
  });
  it("prepares an empty read-only candidate without sealing the week until finalization", async () => {
    const f = await fixture(false); await f.db.delete(homes).where(eq(homes.id, f.home.id));
    const prepared = await f.db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now, readOnlyBaseline: true, persistEmpty: false }));
    expect(prepared).toMatchObject({ kind: "empty", preferenceRevision: f.pref.revision });
    expect(await f.db.select().from(notificationOpportunities)).toEqual([]);
    if (prepared.kind !== "empty") throw new Error("expected empty");
    expect(await f.db.transaction(tx => digest.closeEmptyDigestSelection(tx, prepared))).toBe(true);
    expect((await f.db.select().from(notificationOpportunities))[0].state).toBe("skipped");
  });
  it("does not overwrite a concurrent ready selection while closing a stale empty candidate", async () => {
    const f = await fixture(false); await f.db.delete(homes).where(eq(homes.id, f.home.id));
    const prepared = await f.db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now, readOnlyBaseline: true, persistEmpty: false }));
    if (prepared.kind !== "empty") throw new Error("expected empty");
    const [env] = await f.db.insert(notificationDeliveries).values({ searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-23", digest: true, expiresAt: new Date(f.prepared.window.expiresAt) }).returning();
    await f.db.insert(notificationOpportunities).values({ ...f.prepared.opportunity, searchId: f.searchId, userId: f.owner.id, envelopeId: env.id, state: "selected" });
    const before = await f.db.select().from(notificationOpportunities);
    expect(await f.db.transaction(tx => digest.closeEmptyDigestSelection(tx, prepared))).toBe(false);
    expect(await f.db.select().from(notificationOpportunities)).toEqual(before);
  });
  it("keeps read-only preparation mutation-free and prunes hidden keys only at final attach", async () => {
    const f = await fixture(); await f.db.update(comments).set({ deletedAt: now }).where(eq(comments.id, f.comment.id));
    const before = { items: await f.db.select().from(notificationDigestItems), opportunities: await f.db.select().from(notificationOpportunities), pref: await f.db.select().from(notificationPreferences) };
    const prepared = await f.db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now, readOnlyBaseline: true, persistEmpty: false }));
    expect(prepared).toMatchObject({ kind: "ready", preferenceRevision: f.pref.revision, digestCounts: { homes: 1, comments: 0 } });
    expect(await f.db.select().from(notificationDigestItems)).toEqual(before.items);
    expect(await f.db.select().from(notificationOpportunities)).toEqual(before.opportunities);
    expect(await f.db.select().from(notificationPreferences)).toEqual(before.pref);
    if (prepared.kind !== "ready") throw new Error("expected ready");
    await f.db.transaction(tx => digest.attachDigestSelection(tx, { prepared, envelopeId: f.opportunity.envelopeId! }));
    expect(await f.db.select().from(notificationDigestItems)).toEqual([expect.objectContaining({ eventId: f.homeEvent.id })]);
  });
  it("leaves an entirely hidden existing selection untouched during read-only preparation", async () => {
    const f = await fixture(); await f.db.delete(homes).where(eq(homes.id, f.home.id));
    const before = { items: await f.db.select().from(notificationDigestItems), opportunities: await f.db.select().from(notificationOpportunities) };
    expect(await f.db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now, readOnlyBaseline: true, persistEmpty: false }))).toEqual({ kind: "closed" });
    expect(await f.db.select().from(notificationDigestItems)).toEqual(before.items);
    expect(await f.db.select().from(notificationOpportunities)).toEqual(before.opportunities);
  });
  it("rejects a stale prepared set without deleting a concurrent selection's visible keys", async () => {
    const f = await fixture(false);
    const [late] = await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.updated", homeId: f.home.id, originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: new Date("2026-11-21T12:00:00Z") }).returning();
    const current = await f.db.transaction(tx => digest.prepareDigestSelection(tx, { preferenceId: f.pref.id, batchOn: "2026-11-23", now }));
    if (current.kind !== "ready") throw new Error("expected ready");
    const [env] = await f.db.insert(notificationDeliveries).values({ searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-23", digest: true, expiresAt: new Date(current.window.expiresAt) }).returning();
    await f.db.transaction(tx => digest.attachDigestSelection(tx, { prepared: current, envelopeId: env.id }));
    await expect(f.db.transaction(tx => digest.attachDigestSelection(tx, { prepared: f.prepared, envelopeId: env.id }))).rejects.toThrow("digest_selection_conflict");
    const held = await f.db.select().from(notificationDigestItems);
    expect(held).toHaveLength(3); expect(held.some(item => item.eventId === late.id)).toBe(true);
  });
});
