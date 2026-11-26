import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, notificationDeliveries, notificationDigestItems, notificationOpportunities } from "../../lib/db/schema";
import { projectMailWebhook } from "../../lib/email/webhooks";
import { activeRecipientHash } from "../../lib/email/keys";
import { resetApp } from "../helpers/db";
import { envelopeFixture } from "./fixtures";

describe("docs/specs/notifications.md: digest selection outcomes follow verified mail outcomes", () => {
  beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T12:00:00Z")); await resetApp(); });
  afterEach(() => vi.useRealTimers());
  it("retains consumed keys and keeps a terminal negative outcome across out-of-order delivery", async () => {
    const f = await envelopeFixture(1); const db = getDb(); const now = new Date();
    const providerId = "synthetic-digest-provider-receipt";
    const [envelope] = await db.insert(notificationDeliveries).values({ searchId: f.searchId, userId: f.owner.id, batchOn: f.batchOn,
      digest: true, state: "accepted", attemptCount: 1, firstAttemptAt: now, providerId, expiresAt: new Date(now.getTime() + 7 * 86400000) }).returning();
    const [opportunity] = await db.insert(notificationOpportunities).values({ searchId: f.searchId, userId: f.owner.id, kind: "digest", envelopeId: envelope.id,
      windowStart: new Date(now.getTime() - 7 * 86400000), windowEnd: now, reportingFrom: new Date(now.getTime() - 7 * 86400000),
      expiresAt: envelope.expiresAt, fingerprint: "a".repeat(64), state: "accepted", attemptedAt: now }).returning();
    const eventId = crypto.randomUUID();
    await db.insert(notificationDigestItems).values({ searchId: f.searchId, userId: f.owner.id, source: "search_changes", eventId,
      opportunityId: opportunity.id, envelopeId: envelope.id, occurredAt: now, attemptedAt: now, outcome: "accepted" });
    const hash = activeRecipientHash(f.owner.email);
    await db.insert(mailAttempts).values({ kind: "notification", envelopeId: envelope.id, userId: f.owner.id, recipientHash: hash.hash,
      hashKeyVersion: hash.version, providerId, outcome: "accepted" });
    await projectMailWebhook(crypto.randomUUID(), { type: "email.delivered", data: { email_id: providerId, to: [] } });
    expect((await db.select().from(notificationDigestItems))[0]).toMatchObject({ eventId, outcome: "delivered" });
    await projectMailWebhook(crypto.randomUUID(), { type: "email.bounced", data: { email_id: providerId, to: [], bounce: { type: "Permanent" } } });
    await projectMailWebhook(crypto.randomUUID(), { type: "email.delivered", data: { email_id: providerId, to: [] } });
    expect(await db.select().from(notificationDigestItems)).toMatchObject([{ eventId, outcome: "failed" }]);
  });
});
