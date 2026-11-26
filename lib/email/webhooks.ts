import { and, eq, inArray, not } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { mailAttempts, mailSuppressions, mailWebhookReceipts, notificationDeliveries, notificationOpportunities } from "../db/schema";
import { logEvent } from "../log";
import { settleDigestItems } from "../notifications/digest-lifecycle";
import { activeRecipientHash } from "./keys";
import { checkMailHashKeys, databaseNow, lockMailRuntime, maintainMail } from "./meter";

const statuses: Record<string, string> = { "email.sent": "sent", "email.delivered": "delivered", "email.delivery_delayed": "delayed", "email.failed": "failed", "email.bounced": "bounced", "email.complained": "complained", "email.suppressed": "suppressed" };
const negative = ["failed", "bounced", "complained", "suppressed"];
const projection = z.object({ type: z.string(), data: z.object({ email_id: z.string().min(1).max(200), to: z.array(z.unknown()).catch([]), bounce: z.object({ type: z.string() }).optional() }) });

export async function projectMailWebhook(eventId: string, raw: unknown) {
  // Unknown signed types, including tracking events, retain nothing.
  if (!raw || typeof raw !== "object" || !("type" in raw) || typeof raw.type !== "string" || !statuses[raw.type]) return;
  const event = projection.parse(raw);
  let status = statuses[event.type];
  // Only a hard bounce suppresses; temporary provider delays stay provider-owned.
  if (status === "bounced" && event.data.bounce?.type !== "Permanent") status = "failed";
  await maintainMail();
  await getDb().transaction(async tx => {
    await lockMailRuntime(tx);
    await checkMailHashKeys(tx);
    const attempts = await tx.select().from(mailAttempts).where(eq(mailAttempts.providerId, event.data.email_id));
    // Recipients only enrich a receipt; malformed entries cannot lose an outcome.
    const hashes = event.data.to.flatMap(value => {
      const email = z.email().safeParse(value);
      return email.success ? [activeRecipientHash(email.data)] : [];
    });
    const first = hashes[0] ?? (attempts[0] ? { hash: attempts[0].recipientHash, version: attempts[0].hashKeyVersion } : undefined);
    const [receipt] = await tx.insert(mailWebhookReceipts).values({ eventId, providerId: event.data.email_id, status,
      recipientHash: first?.hash, hashKeyVersion: first?.version, processedAt: await databaseNow(tx),
    }).onConflictDoNothing().returning();
    if (!receipt) return;
    if (["bounced", "complained", "suppressed"].includes(status)) {
      for (const h of [...hashes, ...attempts.map(a => ({ hash: a.recipientHash, version: a.hashKeyVersion }))]) {
        await tx.insert(mailSuppressions).values({ recipientHash: h.hash, hashKeyVersion: h.version, reason: status }).onConflictDoNothing();
      }
    }
    const outcome = status === "sent" ? "accepted" : status;
    await tx.update(mailAttempts).set({ outcome }).where(and(eq(mailAttempts.providerId, event.data.email_id),
      not(inArray(mailAttempts.outcome, negative)), status === "sent" || status === "delayed" ? not(eq(mailAttempts.outcome, "delivered")) : undefined));
    if (status !== "sent" && status !== "delayed") {
      const envelopes = await tx.update(notificationDeliveries).set({ state: status === "delivered" ? "delivered" : "failed", reason: status === "delivered" ? null : status === "suppressed" ? "suppressed_by_provider" : status })
        .where(and(eq(notificationDeliveries.providerId, event.data.email_id), not(eq(notificationDeliveries.state, "failed")))).returning({ id: notificationDeliveries.id, digest: notificationDeliveries.digest });
      for (const envelope of envelopes) {
        await tx.update(notificationOpportunities).set({ state: status === "delivered" ? "delivered" : "failed" }).where(eq(notificationOpportunities.envelopeId, envelope.id));
        if (envelope.digest) await settleDigestItems(tx, envelope.id, status === "delivered" ? "delivered" : "failed");
      }
    }
    logEvent({ event: "notification.webhook", msg: "", reason: status, count: 1 });
  });
}
