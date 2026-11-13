import { Resend } from "resend";
import { htmlForText } from "./html-part";
import type { Mailer } from "./mailer";
import { MailFailure, providerFailure } from "./failure";

export function createResendMailer(options: { client?: Resend; from?: string } = {}): Mailer {
  return {
    async send(mail) {
      const key = process.env.AUTH_RESEND_KEY;
      const from = options.from ?? process.env.EMAIL_FROM;
      if ((!key && !options.client) || !from) throw new MailFailure("configuration");
      const resend = options.client ?? new Resend(key!);
      // This installed SDK logs complete provider errors in development. Silence
      // only this instance's raw logger; application callers emit fixed failures.
      // The fake-fetch canary test guards this boundary on SDK upgrades.
      Object.defineProperty(resend, "logError", { value: () => {}, configurable: true });
      const result = await resend.emails.send({
        from: mail.from ?? from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html ?? htmlForText(mail.text),
        headers: mail.headers,
        replyTo: mail.replyTo,
      }, { idempotencyKey: mail.idempotencyKey, signal: AbortSignal.timeout(10_000) });
      if (result.error) {
        throw providerFailure(result.error.name, result.error.statusCode, result.headers?.["retry-after"] ?? null);
      }
      if (!result.data?.id) throw new MailFailure("transport");
      const retryAfter = Number(result.headers?.["retry-after"]);
      return { providerId: result.data.id, ...(retryAfter > 0 ? { retryAfterMs: Math.ceil(retryAfter * 1000) } : {}) };
    },
  };
}
