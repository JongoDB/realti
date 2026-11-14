import { getEnv } from "../env-runtime";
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

// Instrumentation and application routes share process state, not module caches.
const mailerKey = Symbol.for("realti.localMailer");
const localAdapters = globalThis as typeof globalThis & { [mailerKey]?: Mailer | null };
let production: Mailer | null = null;
let memory: MemoryMailer | null = null;

export function setMailerForTests(mailer: Mailer | null) {
  localAdapters[mailerKey] = mailer;
}

export function getMailer(): Mailer {
  getEnv();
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
  const env = getEnv();
  const override = localAdapters[mailerKey];
  if (override) {
    if (env.VERCEL_ENV !== undefined) throw new Error("VERCEL_ENV: memory mail is local only");
    return override;
  }
  if (env.mailTransport === "memory") return memory ??= new MemoryMailer();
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
