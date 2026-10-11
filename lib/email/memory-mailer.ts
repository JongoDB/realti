import type { Mailer, OutboundMail } from "./mailer";

export class MemoryMailer implements Mailer {
  readonly sent: OutboundMail[] = [];
  failNext = false;

  async send(mail: OutboundMail): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("mailer failed");
    }
    this.sent.push({ to: mail.to, subject: mail.subject, text: mail.text });
  }
}
