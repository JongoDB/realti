import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, mailSuppressions, notificationDeliveries, notificationPreferences } from "../../lib/db/schema";
import { activeRecipientHash } from "../../lib/email/keys";
import { eraseNotificationData, exportOwnNotifications, notificationDataRights } from "../../lib/notifications/data-rights";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { getMailer } from "../../lib/email/mailer";
import { mailWebhookReceipts } from "../../lib/db/schema";

describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await resetApp(); });
  afterEach(() => vi.unstubAllEnvs());
  it("exports only the buyer's personal notification data and erases scope without resetting shared anti-abuse state", async () => {
    const db = getDb(); const owner = await insertUser("owner@example.com"); const other = await insertUser("other@example.com");
    const search = await createSearch(owner.id, "Private search"); if (!search.ok) throw new Error("fixture");
    await db.insert(notificationPreferences).values([{ searchId: search.searchId, userId: owner.id }, { searchId: search.searchId, userId: other.id }]);
    const [envelope] = await db.insert(notificationDeliveries).values({ searchId: search.searchId, userId: owner.id, batchOn: "2026-11-12", expiresAt: new Date() }).returning();
    const hash = activeRecipientHash(owner.email);
    await db.insert(mailAttempts).values({ envelopeId: envelope.id, userId: owner.id, kind: "notification", recipientHash: hash.hash, hashKeyVersion: hash.version, providerId: "provider-1" });
    await db.insert(mailSuppressions).values({ recipientHash: hash.hash, hashKeyVersion: hash.version, reason: "complained" });
    expect(await exportOwnNotifications(other.id, search.searchId)).toBeNull();
    const exported = await exportOwnNotifications(owner.id, search.searchId);
    expect(exported?.preferences).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toMatch(/owner@example|other@example|provider-1|recipientHash|accessEpoch/);
    await db.transaction(tx => eraseNotificationData(tx, { searchId: search.searchId }));
    expect(await db.select().from(notificationPreferences)).toHaveLength(0);
    expect(await db.select().from(notificationDeliveries)).toHaveLength(0);
    expect((await db.select().from(mailAttempts))[0]).toMatchObject({ userId: null, envelopeId: null, providerId: null });
    expect(await db.select().from(mailSuppressions)).toHaveLength(1);
    expect(notificationDataRights).toHaveLength(11);
    expect(await db.select().from(mailAttempts).where(eq(mailAttempts.recipientHash, hash.hash))).toHaveLength(1);
  });
  it("account erasure scrubs core sender correlation through every retained hash-key version", async () => {
    const db = getDb(); const owner = await insertUser("owner@example.com");
    await getMailer().send({ kind: "magic_link", to: owner.email, subject: "synthetic", text: "synthetic" });
    const old = JSON.parse(process.env.MAIL_HASH_KEY!);
    process.env.MAIL_HASH_KEY = JSON.stringify({ active: "test2", keys: { ...old.keys, test2: "second-synthetic-hash-key-for-erasure-only" } });
    try {
      await getMailer().send({ kind: "invitation", to: owner.email, subject: "synthetic", text: "synthetic" });
      await getMailer().send({ kind: "offer", to: "unrelated@example.com", subject: "synthetic", text: "synthetic" });
      await db.transaction(tx => eraseNotificationData(tx, { userId: owner.id }));
      const attempts = await db.select().from(mailAttempts);
      expect(attempts).toHaveLength(3);
      expect(attempts.filter(a => a.providerId === null)).toHaveLength(2);
      expect(attempts.filter(a => a.providerId !== null)).toHaveLength(1);
    } finally { process.env.MAIL_HASH_KEY = JSON.stringify(old); }
  });
  it.each(["", "invalid"])("erasure completes when mail hash configuration is %j", async key => {
    const db = getDb(); const owner = await insertUser("erase@example.com");
    const search = await createSearch(owner.id, "Synthetic"); if (!search.ok) throw new Error("fixture");
    await db.insert(notificationPreferences).values({ searchId: search.searchId, userId: owner.id });
    vi.stubEnv("MAIL_HASH_KEY", key);
    await expect(db.transaction(tx => eraseNotificationData(tx, { userId: owner.id }))).resolves.toBeUndefined();
    expect(await db.select().from(notificationPreferences)).toHaveLength(0);
  });
  it("active sender maintenance removes expired anti-abuse rows and clears payloads while retaining daily identity", async () => {
    const db = getDb(); const now = new Date(); const hash = activeRecipientHash("old@example.com");
    await db.insert(mailAttempts).values({ kind: "offer", recipientHash: hash.hash, hashKeyVersion: hash.version, reservedAt: new Date(now.getTime() - 32 * 86400000) });
    await db.insert(mailWebhookReceipts).values({ eventId: "expired-event", providerId: "expired-message", status: "sent", processedAt: new Date(now.getTime() - 91 * 86400000) });
    const owner = await insertUser("owner@example.com"); const search = await createSearch(owner.id, "Synthetic"); if (!search.ok) throw new Error("fixture");
    const [envelope] = await db.insert(notificationDeliveries).values({ searchId: search.searchId, userId: owner.id, batchOn: "2026-11-11", expiresAt: new Date(now.getTime() - 1000), counts: { today: 3, tomorrow: 0, threeDays: 0, coordinator: 0, warnings: 0 } }).returning();
    await getMailer().send({ kind: "offer", to: "current@example.com", subject: "synthetic", text: "synthetic" });
    expect(await db.select().from(mailAttempts)).toHaveLength(1);
    expect(await db.select().from(mailWebhookReceipts)).toHaveLength(0);
    expect((await db.select().from(notificationDeliveries))[0]).toMatchObject({ id: envelope.id, counts: null });
  });
});
