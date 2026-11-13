import { MemoryMailer } from "./memory-mailer";

export type OutboundMail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  replyTo?: string;
  from?: string;
  kind?: MailKind;
};

export type MailKind = "magic_link" | "invitation" | "offer" | "notification" | "security_notice";
export type MailReceipt = { providerId: string; retryAfterMs?: number };

export interface Mailer {
  send(mail: OutboundMail): Promise<void | MailReceipt>;
}

let override: Mailer | null = null;
let production: Mailer | null = null;
let localMemory: MemoryMailer | null = null;

export function setMailerForTests(mailer: Mailer | null) {
  override = mailer;
}

export function getMailer(): Mailer {
  return {
    async send(mail) {
      const { meteredSend } = await import("./meter");
      return meteredSend(mail, getMailTransport());
    },
  };
}

// Transport-only seam. Application senders use getMailer(); envelopes pass their
// already committed reservation through dispatchReserved instead of charging twice.
export function getMailTransport(): Mailer {
  if (override) return override;
  if (!process.env.VERCEL_ENV && !process.env.AUTH_RESEND_KEY?.trim()) {
    localMemory ??= new MemoryMailer();
    return localMemory;
  }
  production ??= createProductionMailer();
  return production;
}

function createProductionMailer(): Mailer {
  return {
    async send(mail) {
      const { createResendMailer } = await import("./resend-mailer");
      return createResendMailer().send(mail);
    },
  };
}
