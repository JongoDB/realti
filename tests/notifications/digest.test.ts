vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { homes, notificationDeliveries, notificationDigestItems, notificationOpportunities, notificationPreferences, notificationRuntime, searchChanges } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { savePreferences } from "../../lib/notifications/preferences";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { dispatchEnvelope } from "../../lib/notifications/envelopes";
import { selectedRuntime } from "./fixtures";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/notifications.md — weekly digest selection", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-01T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("a write committed after the weekly evaluation is reported once in the next digest", async () => {
    const modulePath = "../../lib/notifications/digest";
    const { prepareDigestSelection, attachDigestSelection, evaluateDigest } = await import(modulePath);
    const { db, mailer } = await resetApp();
    const owner = await insertUser("digest-owner@example.com");
    const search = await createSearch(owner.id, "PRIVATE-SEARCH-CANARY");
    if (!search.ok) throw new Error("fixture search");
    await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date() });
    expect((await savePreferences(owner.id, search.searchId, { reminders: false, digest: true, copies: false })).ok).toBe(true);
    await reconcileDigestAccess(owner.id, search.searchId);
    const [pref] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.searchId, search.searchId));
    let now = new Date("2026-11-23T12:00:00Z"); vi.setSystemTime(now);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Approved synthetic business address");
    const prepare = () => db.transaction(tx => prepareDigestSelection(tx, { preferenceId: pref.id, batchOn: now.toISOString().slice(0, 10), now: now.toISOString() }));
    expect(await prepare()).toMatchObject({ kind: "empty" });
    expect(await db.select().from(notificationDeliveries)).toHaveLength(0);
    expect(await db.select().from(notificationDigestItems)).toHaveLength(0);
    expect(await db.select().from(notificationOpportunities)).toEqual([expect.objectContaining({ kind: "digest", state: "skipped", windowEnd: new Date("2026-11-23T11:45:00Z") })]);

    // Delayed visibility: the committed event keeps its original server timestamp.
    const occurredAt = "2026-11-23T11:44:59.999999Z";
    const event = await db.transaction(async tx => {
      const [home] = await tx.insert(homes).values({ searchId: search.searchId, savedByUserId: owner.id, source: "other",
        canonicalUrl: "https://example.com/delayed-home", sourceUrl: "https://example.com/delayed-home", addressLine: "PRIVATE-ADDRESS-CANARY" }).returning();
      return (await tx.insert(searchChanges).values({ searchId: search.searchId, kind: "home.added", originId: home.id, homeId: home.id,
        captureGeneration: 1, actorUserId: owner.id, occurredAt: sql`${occurredAt}::timestamptz` }).returning())[0];
    });
    expect(await prepare()).toMatchObject({ kind: "closed" });
    expect(await db.select().from(notificationDigestItems)).toHaveLength(0);

    now = new Date("2026-11-30T12:00:00Z"); vi.setSystemTime(now);
    const selected = await db.transaction(async tx => {
      const prepared = await prepareDigestSelection(tx, { preferenceId: pref.id, batchOn: "2026-11-30", now: now.toISOString() });
      expect(prepared).toMatchObject({ kind: "ready", digestCounts: { homes: 1 }, earlierCounts: { homes: 1 }, partial: false });
      if (prepared.kind !== "ready") throw new Error("expected ready digest");
      const [envelope] = await tx.insert(notificationDeliveries).values({ searchId: search.searchId, userId: owner.id, batchOn: "2026-11-30",
        counts: { threeDays: 0, tomorrow: 0, today: 0, coordinator: 0, warnings: 0, digest: prepared.digestCounts },
        digest: true, expiresAt: new Date(prepared.window.expiresAt), evaluatedAt: now }).returning();
      await attachDigestSelection(tx, { prepared, envelopeId: envelope.id });
      return envelope;
    });
    const items = await db.select().from(notificationDigestItems);
    expect(items).toEqual([expect.objectContaining({ source: "search_changes", eventId: event.id, envelopeId: selected.id })]);
    expect((await db.execute(sql`select to_char(occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at from notification_digest_items`)).rows).toEqual([{ at: occurredAt }]);
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("NOTIFY_SEND_ENABLED", "true");
    vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    const run = await selectedRuntime(now);
    const deps = { transport: mailer, now: () => now, evaluate: (tx: Parameters<typeof evaluateDigest>[0], opportunity: Parameters<typeof evaluateDigest>[1]) => evaluateDigest(tx, opportunity, now.toISOString()) };
    expect(await dispatchEnvelope(selected.id, run, deps)).toBe("accepted");
    expect(await dispatchEnvelope(selected.id, run, deps)).toBe("accepted");
    expect(mailer.sent).toHaveLength(1);
    expect(JSON.stringify(mailer.sent)).not.toContain("PRIVATE-");
    expect(await prepare()).toMatchObject({ kind: "closed" });
    expect(await db.select().from(notificationDigestItems)).toHaveLength(1);
  });
});
