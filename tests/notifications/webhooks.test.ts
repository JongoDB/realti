import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, mailSuppressions, mailWebhookReceipts } from "../../lib/db/schema";
import { getMailer } from "../../lib/email/mailer";
import { activeRecipientHash } from "../../lib/email/keys";
import { POST } from "../../app/api/email/resend-webhook/route";
import { resetApp } from "../helpers/db";

const secret = "whsec_" + Buffer.from("synthetic-webhook-key-for-local-tests-only").toString("base64");
function signedRequest(type: string, providerId: string, eventId = crypto.randomUUID(), to: unknown = ["sensitive@example.com"], timestampOffset = 0) {
  const timestamp = String(Math.floor(Date.now() / 1000) + timestampOffset);
  const body = JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: providerId, to, from: "sender@example.com", subject: "PRIVATE-CONTENT-CANARY", bounce: { type: "Permanent", subType: "General", message: "PRIVATE-ERROR-CANARY" } } });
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
  it.each([
    { type: "email.sent", status: "sent", outcome: "accepted", to: "malformed@example.com", suppress: false },
    { type: "email.delivered", status: "delivered", outcome: "delivered", to: null, suppress: false },
    { type: "email.delivery_delayed", status: "delayed", outcome: "delayed", to: { email: "malformed@example.com" }, suppress: false },
    { type: "email.failed", status: "failed", outcome: "failed", to: 42, suppress: false },
    { type: "email.bounced", status: "bounced", outcome: "bounced", to: ["not-an-email"], suppress: true },
    { type: "email.complained", status: "complained", outcome: "complained", to: [null, 42, {}, false], suppress: true },
    { type: "email.suppressed", status: "suppressed", outcome: "suppressed", to: Array(101).fill("not-an-email"), suppress: true },
  ])("records signed $type with malformed to for known and unknown provider IDs", async ({ type, status, outcome, to, suppress }) => {
    const db = getDb();
    const hash = activeRecipientHash("sensitive@example.com");
    await db.insert(mailAttempts).values({ kind: "offer", recipientHash: hash.hash, hashKeyVersion: hash.version, providerId: "known-provider", outcome: "accepted" });
    const knownId = crypto.randomUUID(); const unknownId = crypto.randomUUID();
    expect((await POST(signedRequest(type, "known-provider", knownId, to))).status).toBe(200);
    expect((await POST(signedRequest(type, "unknown-provider", unknownId, to))).status).toBe(200);
    const receipts = await db.select().from(mailWebhookReceipts);
    expect(receipts).toHaveLength(2);
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventId: knownId, providerId: "known-provider", status, recipientHash: hash.hash, hashKeyVersion: hash.version, processedAt: expect.any(Date) }),
      expect.objectContaining({ eventId: unknownId, providerId: "unknown-provider", status, recipientHash: null, hashKeyVersion: null, processedAt: expect.any(Date) }),
    ]));
    expect((await db.select().from(mailAttempts))[0].outcome).toBe(outcome);
    const suppressions = await db.select().from(mailSuppressions);
    expect(suppressions).toHaveLength(suppress ? 1 : 0);
    if (suppress) {
      expect(suppressions[0]).toMatchObject({ recipientHash: hash.hash, hashKeyVersion: hash.version, reason: status });
      await expect(getMailer().send({ to: "sensitive@example.com", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "suppressed" });
      expect((await POST(signedRequest("email.delivered", "known-provider", crypto.randomUUID(), to))).status).toBe(200);
      expect((await db.select().from(mailAttempts))[0].outcome).toBe(outcome);
      expect(await db.select().from(mailSuppressions)).toHaveLength(1);
    }
    expect(JSON.stringify([receipts, suppressions])).not.toMatch(/sensitive@example|malformed@example|not-an-email|PRIVATE-/);
  });
  it("retains parseable recipients in a mixed malformed to array", async () => {
    const hash = activeRecipientHash("sensitive@example.com");
    expect((await POST(signedRequest("email.complained", "unknown-provider", crypto.randomUUID(), ["not-an-email", null, "sensitive@example.com", 42]))).status).toBe(200);
    expect(await getDb().select().from(mailWebhookReceipts)).toEqual([
      expect.objectContaining({ providerId: "unknown-provider", status: "complained", recipientHash: hash.hash, hashKeyVersion: hash.version }),
    ]);
    expect(await getDb().select().from(mailSuppressions)).toEqual([
      expect.objectContaining({ recipientHash: hash.hash, hashKeyVersion: hash.version, reason: "complained" }),
    ]);
  });
  it.each([-301, 301])("rejects an otherwise valid signature with timestamp skew of %i seconds without recording it", async offset => {
    const response = await POST(signedRequest("email.complained", "unknown-provider", crypto.randomUUID(), ["sensitive@example.com"], offset));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(await response.text()).toBe("");
    expect(await getDb().select().from(mailWebhookReceipts)).toHaveLength(0);
    expect(await getDb().select().from(mailSuppressions)).toHaveLength(0);
  });
  it("rejects a signed webhook when RESEND_WEBHOOK_SECRET is missing without recording it", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", undefined);
    const response = await POST(signedRequest("email.complained", "unknown-provider"));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(await response.text()).toBe("");
    expect(await getDb().select().from(mailWebhookReceipts)).toHaveLength(0);
    expect(await getDb().select().from(mailSuppressions)).toHaveLength(0);
  });
  it("ignores unknown signed event types even when to is malformed", async () => {
    expect((await POST(signedRequest("email.opened", "unknown-provider", crypto.randomUUID(), { invalid: true }))).status).toBe(200);
    expect(await getDb().select().from(mailWebhookReceipts)).toHaveLength(0);
    expect(await getDb().select().from(mailSuppressions)).toHaveLength(0);
  });
  it("rejects bodies over 256 KiB before projection", async () => {
    const req = new Request("http://localhost:3000/api/email/resend-webhook", { method: "POST", body: "x".repeat(256 * 1024 + 1) });
    expect((await POST(req)).status).toBe(413);
  });
});
