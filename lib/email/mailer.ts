export type OutboundMail = {
  to: string;
  subject: string;
  text: string;
};

export interface Mailer {
  send(mail: OutboundMail): Promise<void>;
}

let override: Mailer | null = null;
let production: Mailer | null = null;

export function setMailerForTests(mailer: Mailer | null) {
  override = mailer;
}

export function getMailer(): Mailer {
  if (override) return override;
  production ??= createProductionMailer();
  return production;
}

function createProductionMailer(): Mailer {
  return {
    async send(mail) {
      const { createResendMailer } = await import("./resend-mailer");
      await createResendMailer().send(mail);
    },
  };
}
