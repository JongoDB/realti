import { and, count, eq, gt, isNull, min, sql } from "drizzle-orm";
import { authLimitError } from "../auth-limits";
import { getDb } from "../db/client";
import { emailDispatches, invitations, memberships, user, verification } from "../db/schema";
import { safeMagicLink } from "../native/auth-callbacks";
import { logEvent } from "../log";
import { newSignInCode, storeSignInCode } from "../sign-in-code";
import { getMailTransport } from "./mailer";
import { MailFailure } from "./failure";
import { withMailReservation } from "./meter";

const hourMs = 60 * 60 * 1000;

function deliveryCapError(oldest: string | Date | null | undefined) {
  const retryAfter = oldest ? Math.max(1, Math.ceil((new Date(oldest).getTime() + hourMs - Date.now()) / 1000)) : 3600;
  return authLimitError({ ok: false, code: "email_rate", retryAfter });
}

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

// true when SIGNUP_ALLOWLIST keeps this address out: it isn't on the list and has no account, no
// active membership, and no pending invitation. requestMagicLink asks first so sign in can say
// no_access (docs/specs/sign-in-and-account.md § Sign in); deliverMagicLink asks again in case
// Better Auth's endpoint is reached some other way.
export async function allowlistBlocks(email: string) {
  if (allowlistAllows(email)) return false;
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
  });
  return true;
}

// The plain text part; the HTML part is made from it (lib/email/html-part.ts). The code stands
// alone as digits so mail apps offer it for one-time-code autofill.
function signInText(url: string, code: string) {
  return [
    "Sign in to Realti with this link:",
    url,
    "",
    `Or enter this code: ${code}`,
    "",
    "The link and the code work once and expire in 15 minutes. If you didn't ask to sign in, you can ignore this email.",
    "",
  ].join("\n");
}

// One email carries the link and a 6-digit code (docs/specs/sign-in-and-account.md § Email code).
// A blocked, capped, or undelivered address gets no code row, so a request that sends nothing
// never replaces the code from the last email that did go out.
export async function deliverMagicLink(input: {
  email: string; token: string; url?: string;
  callbackURL?: unknown; newUserCallbackURL?: unknown; errorCallbackURL?: unknown;
  metadata?: Record<string, unknown>;
}) {
  const email = input.email.trim().toLowerCase();
  if (await allowlistBlocks(email)) return;
  // Fast preflight precedes reservations and key validation. The existing
  // advisory-locked check below remains authoritative for concurrent requests.
  const [recent] = await getDb().select({ n: count(), oldest: min(emailDispatches.createdAt) }).from(emailDispatches).where(and(
    eq(emailDispatches.kind, "magic_link"), eq(emailDispatches.email, email),
    gt(emailDispatches.createdAt, new Date(Date.now() - hourMs)),
  ));
  if (Number(recent?.n ?? 0) >= 5) throw deliveryCapError(recent?.oldest);
  let report: Promise<void> | undefined;
  try {
  await withMailReservation(email, "magic_link", getMailTransport(), send => getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('magic-link'), hashtext(${email}))`);
    const since = new Date(Date.now() - hourMs);
    const [row] = await tx
      .select({ n: count(), oldest: min(emailDispatches.createdAt) })
      .from(emailDispatches)
      .where(
        and(
          eq(emailDispatches.kind, "magic_link"),
          eq(emailDispatches.email, email),
          gt(emailDispatches.createdAt, since),
        ),
      );
    if (Number(row?.n ?? 0) >= 5) throw deliveryCapError(row?.oldest);
    const code = newSignInCode();
    const codeId = await storeSignInCode(tx, email, code);
    try {
      await send({
        to: email,
        subject: "Sign in to Realti",
        text: signInText(safeMagicLink({ ...input, appLink: input.metadata?.client === "app" }), code),
      });
    } catch (error) {
      report = logEvent({
        error,
        level: "error",
        msg: "magic link email failed",
        event: "email.failed",
      });
      await tx.delete(verification).where(eq(verification.id, codeId));
      return;
    }
    await tx.insert(emailDispatches).values({
      kind: "magic_link",
      email,
    });
  }));
  } catch (error) {
    if (!(error instanceof MailFailure)) throw error;
    await logEvent({ error, level: "error", msg: "magic link email failed", event: "email.failed" });
  } finally {
    // Verification cleanup and mail commits never wait for monitoring HTTP.
    await report;
  }
}
