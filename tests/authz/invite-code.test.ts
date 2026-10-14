import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { sendInviteMagicLinkAction, verifyInviteCodeAction } from "../../app/invite/[token]/actions";
import { requestMagicLink } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { invitations, session, user } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { inviteMember } from "../../lib/invites";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { setTestRequestHeaders } from "../helpers/request-headers";

const origin = "http://localhost:3000";

function tokenFor(mailer: MemoryMailer, email: string) {
  const message = [...mailer.sent].reverse().find((item) => item.to === email && item.text.includes("/invite/"));
  const token = message?.text.match(/\/invite\/([0-9a-f]{64})/)?.[1];
  if (!token) throw new Error(`no invite for ${email}`);
  return token;
}

function codeFor(mailer: MemoryMailer, email: string) {
  const message = [...mailer.sent].reverse().find((item) => item.to === email && item.subject === "Sign in to Realti");
  const code = message?.text.match(/Or enter this code: (\d{6})\n/)?.[1];
  if (!code) throw new Error(`no code for ${email}`);
  return code;
}

async function sessionsFor(email: string) {
  return getDb()
    .select({ id: session.id })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(eq(user.email, email));
}

describe("docs/specs/sign-in-and-account.md", () => {
  let mailer: MemoryMailer;
  let token: string;
  let invitationId: string;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Lake Norman search");
    if (!created.ok) throw new Error(created.code);
    const invited = await inviteMember(buyer.id, created.searchId, "sam@example.com", "family");
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") throw new Error("invite");
    invitationId = invited.invitationId;
    token = tokenFor(mailer, "sam@example.com");
    setTestRequestHeaders(new Headers());
  });

  async function sendInviteEmail() {
    const form = new FormData();
    form.set("token", token);
    expect(await redirectPath(() => sendInviteMagicLinkAction(form))).toBe(`/invite/${token}?sent=1`);
    return codeFor(mailer, "sam@example.com");
  }

  it("signs the invited address in with its code and comes back to the invite", async () => {
    const code = await sendInviteEmail();
    expect(await redirectPath(() => verifyInviteCodeAction(token, code))).toBe(`/invite/${token}`);
    expect(await sessionsFor("sam@example.com")).toHaveLength(1);
  });

  it("uses the invitation's email, never another address's code", async () => {
    await sendInviteEmail();
    // A code mailed to someone else doesn't sign anyone in through this invite.
    await requestMagicLink({ email: "mallory@example.com", origin, callbackUrl: "/" });
    const otherCode = codeFor(mailer, "mallory@example.com");
    expect(await verifyInviteCodeAction(token, otherCode)).toEqual({ ok: false, code: "code_invalid" });
    expect(await sessionsFor("mallory@example.com")).toHaveLength(0);
    expect(await sessionsFor("sam@example.com")).toHaveLength(0);
  });

  it("refuses a wrong code and sends a closed invite back to its page", async () => {
    const code = await sendInviteEmail();
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await verifyInviteCodeAction(token, wrong)).toEqual({ ok: false, code: "code_invalid" });

    await getDb().update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, invitationId));
    expect(await redirectPath(() => verifyInviteCodeAction(token, code))).toBe(`/invite/${token}`);
    expect(await sessionsFor("sam@example.com")).toHaveLength(0);
    expect(await redirectPath(() => verifyInviteCodeAction("not-a-token", code))).toBe("/login");
  });
});
