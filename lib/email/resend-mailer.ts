import { Resend } from "resend";
import { htmlForText } from "./html-part";
import type { Mailer } from "./mailer";

export function createResendMailer(): Mailer {
  return {
    async send(mail) {
      const key = process.env.AUTH_RESEND_KEY;
      const from = process.env.EMAIL_FROM;
      if (!key || !from) throw new Error("email is not configured");
      const resend = new Resend(key);
      const result = await resend.emails.send({
        from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: htmlForText(mail.text),
      });
      if (result.error) {
        const name = result.error.name;
        throw new Error(name ? `email send failed: ${name}` : "email send failed");
      }
    },
  };
}
