import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { acceptInviteAction } from "../../app/invite/[token]/actions";
import InvitePage from "../../app/invite/[token]/page";
import NotFound from "../../app/not-found";
import { getDb } from "../../lib/db/client";
import { invitations, memberships } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { inviteMember, loadInvite } from "../../lib/invites";
import { setDisplayName } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

const rawCodes = ["invite_revoked", "invite_expired", "invite_email_mismatch", "INVALID_TOKEN"];

function tokenFor(mailer: MemoryMailer, email: string) {
  const message = [...mailer.sent].reverse().find((item) => item.to === email && item.text.includes("/invite/"));
  const token = message?.text.match(/\/invite\/([0-9a-f]{64})/)?.[1];
  if (!token) throw new Error(`no invite for ${email}`);
  return token;
}

async function renderInvite(token: string, query: Record<string, string> = {}) {
  return renderToStaticMarkup(
    await InvitePage({ params: Promise.resolve({ token }), searchParams: Promise.resolve(query) }),
  );
}

function expectNoCodes(html: string) {
  for (const code of rawCodes) expect(html).not.toContain(code);
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let searchId: string;
  let token: string;
  let invitationId: string;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
    const buyer = await insertUser("buyer@example.com");
    await setDisplayName(buyer.id, "Bea Lane");
    const created = await createSearch(buyer.id, "Lake Norman search");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    const invited = await inviteMember(buyer.id, searchId, "sam@example.com", "family");
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") throw new Error("invite");
    invitationId = invited.invitationId;
    token = tokenFor(mailer, "sam@example.com");
    setTestRequestHeaders(new Headers());
  });

  it("names who invited them by first name", async () => {
    expect(await loadInvite(token)).toMatchObject({ state: "open", invitedBy: "Bea", role: "family" });
  });

  it("shows a signed-out guest the search, who invited them, the role, and a sign-in link", async () => {
    const html = await renderInvite(token);
    expect(html).not.toContain('class="legacy');
    expect(elements(html, "h1")[0]?.text).toBe("Lake Norman search");
    const text = textContent(html);
    expect(text).toContain("Bea invited you to join as a family/friend.");
    expect(text).toContain("Family/friend");
    expect(text).toContain("You'll see the homes, votes, and comments. Household notes and offer requests stay with the household.");
    expect(text).toMatch(/This invite expires [A-Z][a-z]{2} \d{1,2}\./);
    expect(html).toMatch(/<input[^>]*value="sam@example.com"[^>]*readonly=""|<input[^>]*readonly=""[^>]*value="sam@example.com"/i);
    expect(buttonNames(html)).toEqual(["Email me a sign-in link"]);
    expectNoCodes(html);

    // Better Auth sends an expired or used link back to the invite with ?error=.
    const expiredLink = await renderInvite(token, { error: "INVALID_TOKEN" });
    const [alert] = elements(expiredLink, "p").filter((p) => p.attrs.role === "alert");
    expect(alert?.text).toBe("That link expired. Send a new one.");
    expectNoCodes(expiredLink);

    const sent = textContent(await renderInvite(token, { sent: "1" }));
    expect(sent).toContain("Check your email");
    expect(sent).toContain("We sent a sign-in link and a code to sam@example.com.");
  });

  it("gives the invited person Accept, and an error sentence if accepting fails", async () => {
    const sam = await signIn("sam@example.com", mailer);
    const html = await renderInvite(token);
    expect(buttonNames(html)).toEqual(["Accept"]);
    expect(textContent(html)).toContain("Signed in as sam@example.com");

    const form = new FormData();
    form.set("token", token);
    expect(await redirectPath(() => acceptInviteAction(null, form))).toBe(`/s/${searchId}`);
    const [membership] = await getDb().select().from(memberships).where(eq(memberships.userId, sam.userId));
    expect(membership?.role).toBe("family");

    await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, sam.userId));
    expect(await acceptInviteAction(null, form)).toEqual({ ok: false, code: "invite_revoked" });
  });

  it("shows a mismatched session both emails and Sign out", async () => {
    await signIn("other@example.com", mailer);
    const html = await renderInvite(token);
    expect(elements(html, "h1")[0]?.text).toBe("This invite is for a different email");
    const text = textContent(html);
    expect(text).toContain("It was sent to sam@example.com. You're signed in as other@example.com.");
    expect(text).toContain("Lake Norman search");
    expect(buttonNames(html)).toEqual(["Sign out"]);
    expectNoCodes(html);
  });

  it("says plainly when an invite was canceled or expired, with one next step", async () => {
    await getDb().update(invitations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invitations.id, invitationId));
    const expired = await renderInvite(token);
    expect(elements(expired, "h1")[0]?.text).toBe("This invite expired");
    expect(textContent(expired)).toContain("Invites last 14 days. Ask the person who invited you to send a new one.");
    expect(links(expired).filter((link) => link.name !== "Realti, home")).toEqual([{ name: "Sign in", href: "/login" }]);
    expect(expired).not.toContain("sam@example.com");
    expectNoCodes(expired);

    await getDb().update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, invitationId));
    await signIn("sam@example.com", mailer);
    const revoked = await renderInvite(token);
    expect(elements(revoked, "h1")[0]?.text).toBe("This invite isn't active anymore");
    expect(links(revoked).filter((link) => link.name !== "Realti, home")).toEqual([{ name: "Go to your searches", href: "/" }]);
    expectNoCodes(revoked);
  });

  it("titles its dead ends at the same size as not found and errors", async () => {
    const pageTitle = elements(renderToStaticMarkup(createElement(NotFound)), "h1")[0]?.attrs.class;
    expect(pageTitle).toBeDefined();
    await signIn("other@example.com", mailer);
    const mismatch = await renderInvite(token);
    await getDb().update(invitations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invitations.id, invitationId));
    const expired = await renderInvite(token);
    await getDb().update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, invitationId));
    const revoked = await renderInvite(token);
    for (const html of [mismatch, expired, revoked]) {
      expect(elements(html, "h1")[0]?.attrs.class).toBe(pageTitle);
    }
  });
});
