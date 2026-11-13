import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, mailSuppressions, notificationDeliveries, notificationPreferences } from "../../lib/db/schema";
import { activeRecipientHash } from "../../lib/email/keys";
import { eraseNotificationData, exportOwnNotifications, notificationDataRights } from "../../lib/notifications/data-rights";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await resetApp(); });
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
    expect(notificationDataRights).toHaveLength(8);
    expect(await db.select().from(mailAttempts).where(eq(mailAttempts.recipientHash, hash.hash))).toHaveLength(1);
  });
});
