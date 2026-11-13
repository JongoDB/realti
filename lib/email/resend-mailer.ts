import { Resend } from "resend";
import { htmlForText } from "./html-part";
import type { Mailer } from "./mailer";
import { MailFailure, providerFailure } from "./failure";

export function createResendMailer(): Mailer {
  return {
    async send(mail) {
      const key = process.env.AUTH_RESEND_KEY;
      const from = process.env.EMAIL_FROM;
      if (!key || !from) throw new MailFailure("configuration");
      const resend = new Resend(key);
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
