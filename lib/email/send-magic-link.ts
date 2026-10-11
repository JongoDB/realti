import { and, count, eq, gt } from "drizzle-orm";
import { getDb } from "../db/client";
import { emailDispatches } from "../db/schema";
import { logEvent } from "../log";
import { isMagicLinkRecipientAllowed } from "./allowlist";
import { getMailer } from "./mailer";

const hourMs = 60 * 60 * 1000;

async function magicLinkCapReached(email: string) {
  const since = new Date(Date.now() - hourMs);
  const [row] = await getDb()
    .select({ n: count() })
    .from(emailDispatches)
    .where(
      and(
        eq(emailDispatches.kind, "magic_link"),
        eq(emailDispatches.email, email),
        gt(emailDispatches.createdAt, since),
      ),
    );
  return Number(row?.n ?? 0) >= 5;
}

export async function deliverMagicLink(input: { email: string; url: string; token: string }) {
  const email = input.email.trim().toLowerCase();
  if (await magicLinkCapReached(email)) return;
  if (!(await isMagicLinkRecipientAllowed(email))) {
    logEvent({
      level: "info",
      msg: "signup blocked by allowlist",
      event: "auth.signup_blocked",
      email,
    });
    return;
  }
  try {
    await getMailer().send({
      to: email,
      subject: "Sign in to Realti",
      text: `${input.url}\n\nThis link expires in 15 minutes.\n`,
    });
  } catch {
    logEvent({
      level: "error",
      msg: "magic link email failed",
      event: "email.failed",
    });
    return;
  }
  await getDb().insert(emailDispatches).values({
    kind: "magic_link",
    email,
  });
}
