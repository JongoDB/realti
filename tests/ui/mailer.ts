import { MemoryMailer } from "../../lib/email/memory-mailer";
import type { OutboundMail } from "../../lib/email/mailer";

// An explicit failure for the People error-copy fixture. Every other message stays
// in memory. Installed only after instrumentation's local E2E boundary check.
export class E2EMailer extends MemoryMailer {
  override async send(mail: OutboundMail) {
    if (mail.to === "cousin@example.com") throw new Error("fixture_mail_failure");
    return super.send(mail);
  }
}
