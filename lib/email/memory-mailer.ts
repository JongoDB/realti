import type { Mailer, OutboundMail } from "./mailer";
import { MailFailure } from "./failure";

export class MemoryMailer implements Mailer {
  readonly sent: OutboundMail[] = [];
  failNext = false;
  readonly outcomes: (MailFailure | "unknown")[] = [];
  private readonly receipts = new Map<string, { providerId: string }>();
  private readonly payloads = new Map<string, string>();

  async send(mail: OutboundMail) {
    if (this.failNext) {
      this.failNext = false;
      throw new MailFailure("transport");
    }
    const outcome = this.outcomes.shift();
    if (outcome instanceof MailFailure) throw outcome;
    const existing = mail.idempotencyKey && this.receipts.get(mail.idempotencyKey);
    if (existing && this.payloads.get(mail.idempotencyKey!) !== JSON.stringify(mail)) throw new MailFailure("payload_mismatch");
    if (existing) return existing;
    this.sent.push(structuredClone(mail));
    const receipt = { providerId: crypto.randomUUID() };
    if (mail.idempotencyKey) { this.receipts.set(mail.idempotencyKey, receipt); this.payloads.set(mail.idempotencyKey, JSON.stringify(mail)); }
    if (outcome === "unknown") throw new MailFailure("timeout");
    return receipt;
  }
}
