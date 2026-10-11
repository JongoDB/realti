import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { emailDispatches, invitations, memberships, user } from "../db/schema";
import { logEvent } from "../log";
import { getMailer } from "./mailer";

const hourMs = 60 * 60 * 1000;

function allowlistAllows(email: string) {
  const raw = process.env.SIGNUP_ALLOWLIST;
  if (raw == null) return true;
  const emails = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (emails.length === 0) return true;
  return emails.includes(email);
}

async function allowlistBlocks(email: string) {
  if (allowlistAllows(email)) return false;
  // A non-empty allowlist blocks strangers only. A user row, an active membership,
  // or a still-pending invite is enough to send.
  const db = getDb();
  const [existingUser] = await db
    .select({ id: user.id })
    .from(user)
    .where(sql`lower(${user.email}) = ${email}`)
    .limit(1);
  if (existingUser) return false;
  const [active] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(sql`lower(${user.email}) = ${email}`, isNull(memberships.removedAt)))
    .limit(1);
  if (active) return false;
  const [pending] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.email, email),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (pending) return false;
  logEvent({
    level: "info",
    msg: "signup blocked by allowlist",
    event: "auth.signup_blocked",
    email,
  });
  return true;
}

export async function deliverMagicLink(input: { email: string; url: string; token: string }) {
  const email = input.email.trim().toLowerCase();
  if (await allowlistBlocks(email)) return;
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('magic-link'), hashtext(${email}))`);
    const since = new Date(Date.now() - hourMs);
    const [row] = await tx
      .select({ n: count() })
      .from(emailDispatches)
      .where(
        and(
          eq(emailDispatches.kind, "magic_link"),
          eq(emailDispatches.email, email),
          gt(emailDispatches.createdAt, since),
        ),
      );
    if (Number(row?.n ?? 0) >= 5) return;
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
    await tx.insert(emailDispatches).values({
      kind: "magic_link",
      email,
    });
  });
}
