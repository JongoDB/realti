import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, mailSuppressions, mailWebhookReceipts } from "../../lib/db/schema";
import { getMailer } from "../../lib/email/mailer";
import { activeRecipientHash } from "../../lib/email/keys";
import { POST } from "../../app/api/email/resend-webhook/route";
import { resetApp } from "../helpers/db";

const secret = "whsec_" + Buffer.from("synthetic-webhook-key-for-local-tests-only").toString("base64");
function signedRequest(type: string, providerId: string, eventId = crypto.randomUUID(), to = "sensitive@example.com") {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: providerId, to: [to], from: "sender@example.com", subject: "PRIVATE-CONTENT-CANARY", bounce: { type: "Permanent", subType: "General", message: "PRIVATE-ERROR-CANARY" } } });
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${eventId}.${timestamp}.${body}`).digest("base64");
  return new Request("http://localhost:3000/api/email/resend-webhook", { method: "POST", body, headers: { "svix-id": eventId, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` } });
}
describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await resetApp(); vi.stubEnv("RESEND_WEBHOOK_SECRET", secret); });
  afterEach(() => vi.unstubAllEnvs());
  it("verifies raw signatures, deduplicates receipts and keeps terminal negative outcomes across out-of-order delivery", async () => {
    const logs: unknown[] = []; vi.spyOn(console, "log").mockImplementation(x => logs.push(x));
    try {
      const db = getDb(); const hash = activeRecipientHash("sensitive@example.com");
      await db.insert(mailAttempts).values({ kind: "offer", recipientHash: hash.hash, hashKeyVersion: hash.version, providerId: "provider-message-1", outcome: "accepted" });
      const eventId = crypto.randomUUID();
      expect((await POST(signedRequest("email.bounced", "provider-message-1", eventId))).status).toBe(200);
      expect((await POST(signedRequest("email.bounced", "provider-message-1", eventId))).status).toBe(200);
      expect((await POST(signedRequest("email.delivered", "provider-message-1"))).status).toBe(200);
      expect((await db.select().from(mailAttempts))[0].outcome).toBe("bounced");
      expect(await db.select().from(mailSuppressions)).toHaveLength(1);
      expect(await db.select().from(mailWebhookReceipts)).toHaveLength(2);
      await expect(getMailer().send({ to: " SENSITIVE@example.com ", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "suppressed" });
      expect(JSON.stringify([logs, await db.select().from(mailWebhookReceipts), await db.select().from(mailSuppressions)])).not.toMatch(/sensitive@example|PRIVATE-|sender@example/);
      const bad = signedRequest("email.delivered", "provider-message-1"); bad.headers.set("svix-signature", "v1,wrong");
      expect((await POST(bad)).status).toBe(400);
      expect((await POST(signedRequest("email.opened", "provider-message-1"))).status).toBe(200);
      expect(await db.select().from(mailWebhookReceipts)).toHaveLength(2);
    } finally { vi.restoreAllMocks(); }
  });
  it("suppresses a verified unknown provider recipient without looking up a household and retains old hash-key suppression through rotation", async () => {
    expect((await POST(signedRequest("email.complained", "unknown-provider-id"))).status).toBe(200);
    const ring = JSON.parse(process.env.MAIL_HASH_KEY!); ring.active = "test2"; ring.keys.test2 = "second-synthetic-recipient-hash-key-123456789";
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify(ring));
    await expect(getMailer().send({ to: "sensitive@example.com", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "suppressed" });
    expect(await getDb().select().from(mailAttempts)).toHaveLength(0);
  });
  it("rejects bodies over 256 KiB before projection", async () => {
    const req = new Request("http://localhost:3000/api/email/resend-webhook", { method: "POST", body: "x".repeat(256 * 1024 + 1) });
    expect((await POST(req)).status).toBe(413);
  });
});
