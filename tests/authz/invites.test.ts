import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { PglitePreparedQuery } from "drizzle-orm/pglite/session";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptInviteAction, sendInviteMagicLinkAction, signOutOfInviteAction } from "../../app/invite/[token]/actions";
import InvitePage from "../../app/invite/[token]/page";
import MembersPage from "../../app/s/[searchId]/members/page";
import { renameSearchAction } from "../../app/s/[searchId]/settings/actions";
import SettingsPage from "../../app/s/[searchId]/settings/page";
import { getSession, requestMagicLink } from "../../lib/auth";
import { signOutLabel } from "../../lib/copy";
import { getDb } from "../../lib/db/client";
import { emailDispatches, invitations, memberships, user } from "../../lib/db/schema";
import { acceptInvite, inviteMember, revokeInvite } from "../../lib/invites";
import { listPendingInvites, removeMember, renameSearch, setDisplayName } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { middleware } from "../../middleware";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

const origin = "http://localhost:3000";

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function inviteToken(text: string) {
  const match = text.match(/\/invite\/([0-9a-f]{64})/i);
  if (!match?.[1]) throw new Error("invite token missing");
  return match[1].toLowerCase();
}

function latestInvite(sent: { to: string; text: string }[], email: string) {
  const message = [...sent].reverse().find((item) => item.to === email && item.text.includes("/invite/"));
  if (!message) throw new Error(`invite mail missing for ${email}`);
  return inviteToken(message.text);
}

async function dispatchCount(email: string) {
  const rows = await getDb().select().from(emailDispatches).where(eq(emailDispatches.email, email));
  return rows.length;
}

describe("docs/specs/shared-search.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("stores the invite token as sha256 and does not log the raw token", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    try {
      const { mailer } = await resetApp();
      const buyer = await insertUser("buyer@example.com");
      const search = await createSearch(buyer.id, "Oak Street");
      expect(search.ok).toBe(true);
      if (!search.ok) return;
      const result = await inviteMember(buyer.id, search.searchId, "Partner@Example.com", "partner");
      expect(result).toMatchObject({ ok: true, emailDelivered: true });
      if (!result.ok || !("invitationId" in result) || typeof result.invitationId !== "string") return;
      const raw = latestInvite(mailer.sent, "partner@example.com");
      const message = mailer.sent.find((item) => item.to === "partner@example.com");
      const [row] = await getDb().select().from(invitations).where(eq(invitations.id, result.invitationId));
      expect(row?.tokenHash).toBe(sha256(raw));
      expect(row?.tokenHash).not.toBe(raw);
      expect(row?.email).toBe("partner@example.com");
      expect(JSON.stringify(row)).not.toContain(raw);
      expect(message?.text).toContain(`/invite/${raw}`);
      expect(message?.text).toContain("Oak Street");
      expect(message?.text).toContain("Partner");
      expect(message?.text).toContain("14 days");
      expect(logs.join("\n")).not.toContain(raw);
      expect(logs.join("\n")).not.toContain(`/invite/${raw}`);
    } finally {
      spy.mockRestore();
    }
  });

  it("renders an invite without a session and does not redirect it through login", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const raw = latestInvite(mailer.sent, "partner@example.com");
    setTestRequestHeaders(new Headers());

    const page = await InvitePage({
      params: Promise.resolve({ token: raw }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("partner@example.com");
    expect(html).toContain("Oak Street");
    expect(html).toContain("Partner");
    expect(html).toContain(raw);
    expect(html).not.toContain("/login");
    expect(html).not.toContain("http://");
    expect(html).not.toContain("https://");

    const response = await middleware(new NextRequest(`${origin}/invite/${raw}`));
    const location = response.headers.get("location") ?? "";
    expect(response.status).toBe(200);
    expect(location).not.toContain("/login");
    expect(location).not.toContain(raw);
  });

  it("shows an email mismatch, signs out to the same invite, then accepts", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const raw = latestInvite(mailer.sent, "partner@example.com");

    const other = await signIn("other@example.com", mailer);
    const mismatch = await InvitePage({
      params: Promise.resolve({ token: raw }),
      searchParams: Promise.resolve({}),
    });
    const mismatchHtml = renderToStaticMarkup(mismatch);
    expect(mismatchHtml).toContain("partner@example.com");
    expect(mismatchHtml).toContain("other@example.com");
    expect(mismatchHtml).toContain("Oak Street");
    expect(mismatchHtml).toContain("Partner");
    expect(mismatchHtml).toContain(signOutLabel);
    expect(mismatchHtml).not.toContain(">Accept<");

    const mismatched = await acceptInvite(other.userId, raw);
    expect(mismatched).toEqual({ ok: false, code: "invite_email_mismatch" });
    const [stillPending] = await getDb().select().from(invitations).where(eq(invitations.id, invited.invitationId));
    expect(stillPending?.acceptedAt).toBeNull();
    const premature = await getDb().select().from(memberships).where(eq(memberships.userId, other.userId));
    expect(premature).toHaveLength(0);

    const form = new FormData();
    form.set("token", raw);
    const signedOut = await redirectPath(() => signOutOfInviteAction(form));
    expect(signedOut).toBe(`/invite/${raw}`);
    expect(await getSession()).toBeNull();

    setTestRequestHeaders(new Headers());
    const cleared = await InvitePage({
      params: Promise.resolve({ token: raw }),
      searchParams: Promise.resolve({}),
    });
    const clearedHtml = renderToStaticMarkup(cleared);
    expect(clearedHtml).toContain("partner@example.com");
    expect(clearedHtml).not.toContain("other@example.com");

    const partner = await signIn("partner@example.com", mailer);
    const acceptForm = new FormData();
    acceptForm.set("token", raw);
    const path = await redirectPath(() => acceptInviteAction(null, acceptForm));
    expect(path).toBe(`/s/${created.searchId}`);
    const [membership] = await getDb()
      .select()
      .from(memberships)
      .where(eq(memberships.userId, partner.userId));
    expect(membership?.searchId).toBe(created.searchId);
    expect(membership?.role).toBe("partner");
    expect(membership?.removedAt).toBeNull();
    const [accepted] = await getDb().select().from(invitations).where(eq(invitations.id, invited.invitationId));
    expect(accepted?.acceptedAt).not.toBeNull();

    const again = await acceptInvite(partner.userId, raw);
    expect(again).toEqual({ ok: true, code: "already_member", searchId: created.searchId });
    const secondPath = await redirectPath(() => acceptInviteAction(null, acceptForm));
    expect(secondPath).toBe(`/s/${created.searchId}`);
  });

  it("rejects expired, revoked, and unknown tokens without revealing an email", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const raw = latestInvite(mailer.sent, "partner@example.com");

    await getDb()
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitations.id, invited.invitationId));
    const expiredPage = await InvitePage({
      params: Promise.resolve({ token: raw }),
      searchParams: Promise.resolve({}),
    });
    const expiredHtml = renderToStaticMarkup(expiredPage);
    // docs/specs/ui-overhaul.md: a plain sentence, never the code.
    expect(expiredHtml).toContain("This invite expired");
    expect(expiredHtml).not.toContain("invite_expired");
    expect(expiredHtml).not.toContain("partner@example.com");
    expect(await acceptInvite(buyer.id, raw)).toEqual({ ok: false, code: "invite_expired" });

    await getDb()
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), revokedAt: new Date() })
      .where(eq(invitations.id, invited.invitationId));
    const revokedPage = await InvitePage({
      params: Promise.resolve({ token: raw }),
      searchParams: Promise.resolve({}),
    });
    expect(renderToStaticMarkup(revokedPage)).toContain("This invite isn&#x27;t active anymore");
    expect(renderToStaticMarkup(revokedPage)).not.toContain("invite_revoked");
    expect(renderToStaticMarkup(revokedPage)).not.toContain("partner@example.com");
    expect(await acceptInvite(buyer.id, raw)).toEqual({ ok: false, code: "invite_revoked" });

    const unknown = "ab".repeat(32);
    const unknownPage = await InvitePage({
      params: Promise.resolve({ token: unknown }),
      searchParams: Promise.resolve({}),
    });
    const unknownHtml = renderToStaticMarkup(unknownPage);
    expect(unknownHtml).toContain("This invite isn&#x27;t active anymore");
    expect(unknownHtml).not.toContain("invite_revoked");
    expect(unknownHtml).not.toContain("@");
    expect(await acceptInvite(buyer.id, unknown)).toEqual({ ok: false, code: "invite_revoked" });
    expect(await revokeInvite(buyer.id, created.searchId, invited.invitationId)).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("returns forbidden when a partner invites", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await getDb().insert(memberships).values({
      searchId: created.searchId,
      userId: partner.id,
      role: "partner",
    });
    const result = await inviteMember(partner.id, created.searchId, "new@example.com", "partner");
    expect(result).toEqual({ ok: false, code: "forbidden" });
    expect(mailer.sent).toHaveLength(0);
    expect(await inviteMember(buyer.id, created.searchId, "new@example.com", "buyer")).toEqual({
      ok: false,
      code: "validation",
    });
  });

  it("enforces partner and realtor caps and ignores the pending invite being replaced", async () => {
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    for (let index = 0; index < 5; index += 1) {
      const person = await insertUser(`active${index}@example.com`);
      await getDb().insert(memberships).values({
        searchId: created.searchId,
        userId: person.id,
        role: "partner",
      });
    }
    const pending = await inviteMember(buyer.id, created.searchId, "pending@example.com", "partner");
    expect(pending).toMatchObject({ ok: true, emailDelivered: true });
    if (!pending.ok || !("invitationId" in pending) || typeof pending.invitationId !== "string") return;
    expect(await inviteMember(buyer.id, created.searchId, "overflow@example.com", "partner")).toEqual({
      ok: false,
      code: "role_cap",
    });
    const replaced = await inviteMember(buyer.id, created.searchId, "pending@example.com", "partner");
    expect(replaced).toMatchObject({ ok: true, emailDelivered: true });
    const [previous] = await getDb().select().from(invitations).where(eq(invitations.id, pending.invitationId));
    expect(previous?.revokedAt).not.toBeNull();

    for (let index = 0; index < 2; index += 1) {
      const person = await insertUser(`realtor${index}@example.com`);
      await getDb().insert(memberships).values({
        searchId: created.searchId,
        userId: person.id,
        role: "realtor",
      });
    }
    expect(await inviteMember(buyer.id, created.searchId, "realtor-extra@example.com", "realtor")).toEqual({
      ok: false,
      code: "role_cap",
    });
  });

  it("counts revoked invitations toward the rate cap and does not count already_member", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const member = await insertUser("ada@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await getDb().insert(memberships).values({
      searchId: created.searchId,
      userId: member.id,
      role: "partner",
    });
    for (let index = 0; index < 20; index += 1) {
      const invited = await inviteMember(buyer.id, created.searchId, `p${index}@example.com`, "partner");
      expect(invited).toMatchObject({ ok: true, emailDelivered: true });
      if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
      expect(await revokeInvite(buyer.id, created.searchId, invited.invitationId)).toEqual({ ok: true });
    }
    const before = await getDb().select().from(invitations).where(eq(invitations.searchId, created.searchId));
    expect(before).toHaveLength(20);
    const duplicate = await inviteMember(buyer.id, created.searchId, "ada@example.com", "partner");
    expect(duplicate).toEqual({ ok: true, code: "already_member", searchId: created.searchId });
    const afterMember = await getDb().select().from(invitations).where(eq(invitations.searchId, created.searchId));
    expect(afterMember).toHaveLength(20);
    expect(mailer.sent.filter((message) => message.to === "ada@example.com")).toHaveLength(0);
    expect(await inviteMember(buyer.id, created.searchId, "extra@example.com", "partner")).toEqual({
      ok: false,
      code: "invite_rate",
    });
    const after = await getDb().select().from(invitations).where(eq(invitations.searchId, created.searchId));
    expect(after).toHaveLength(20);
  });

  it("keeps the invitation when mail fails and a retry revokes that token", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    try {
      const { mailer } = await resetApp();
      const buyer = await signIn("buyer@example.com", mailer);
      const created = await createSearch(buyer.userId, "Oak Street");
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      mailer.failNext = true;
      const failed = await inviteMember(buyer.userId, created.searchId, "partner@example.com", "partner");
      expect(failed).toMatchObject({ ok: true, emailDelivered: false });
      if (!failed.ok || !("invitationId" in failed) || typeof failed.invitationId !== "string") return;
      expect(failed.invitationId).toEqual(expect.any(String));
      const [kept] = await getDb().select().from(invitations).where(eq(invitations.id, failed.invitationId));
      expect(kept?.revokedAt).toBeNull();
      expect(kept?.email).toBe("partner@example.com");
      expect(logs.join("\n")).toContain("email.failed");
      expect(logs.join("\n")).not.toContain("/invite/");

      const page = await MembersPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      });
      expect(renderToStaticMarkup(page)).toContain("partner@example.com");

      const retried = await inviteMember(buyer.userId, created.searchId, "partner@example.com", "partner");
      expect(retried).toMatchObject({ ok: true, emailDelivered: true });
      if (!retried.ok || !("invitationId" in retried) || typeof retried.invitationId !== "string") return;
      expect(retried.invitationId).not.toBe(failed.invitationId);
      const [revoked] = await getDb().select().from(invitations).where(eq(invitations.id, failed.invitationId));
      expect(revoked?.revokedAt).not.toBeNull();
      const raw = latestInvite(mailer.sent, "partner@example.com");
      const [fresh] = await getDb().select().from(invitations).where(eq(invitations.id, retried.invitationId));
      expect(fresh?.tokenHash).toBe(sha256(raw));
      expect(fresh?.revokedAt).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("returns not_found when the buyer invites on another search", async () => {
    const buyerA = await insertUser("a@example.com");
    const buyerB = await insertUser("b@example.com");
    const searchA = await createSearch(buyerA.id, "A");
    const searchB = await createSearch(buyerB.id, "B");
    expect(searchA.ok && searchB.ok).toBe(true);
    if (!searchA.ok || !searchB.ok) return;
    expect(await inviteMember(buyerA.id, searchB.searchId, "partner@example.com", "partner")).toEqual({
      ok: false,
      code: "not_found",
    });
    const rows = await getDb().select().from(invitations).where(eq(invitations.searchId, searchB.searchId));
    expect(rows).toHaveLength(0);
  });

  it("removes a member, blocks the original token, and lets a new invite restore access", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const original = latestInvite(mailer.sent, "partner@example.com");
    const partner = await signIn("partner@example.com", mailer);
    expect((await acceptInvite(partner.userId, original)).ok).toBe(true);

    const pendingHash = sha256("c".repeat(64));
    await getDb().insert(invitations).values({
      searchId: created.searchId,
      email: "partner@example.com",
      role: "partner",
      tokenHash: pendingHash,
      invitedByUserId: buyer.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    expect(await removeMember(buyer.id, created.searchId, partner.userId)).toEqual({ ok: true });
    const [removed] = await getDb().select().from(memberships).where(eq(memberships.userId, partner.userId));
    expect(removed?.removedAt).not.toBeNull();
    const [accepted] = await getDb().select().from(invitations).where(eq(invitations.id, invited.invitationId));
    expect(accepted?.acceptedAt).not.toBeNull();
    expect(accepted?.revokedAt).toBeNull();
    const [pending] = await getDb().select().from(invitations).where(eq(invitations.tokenHash, pendingHash));
    expect(pending?.revokedAt).not.toBeNull();

    const blocked = await acceptInvite(partner.userId, original);
    expect(blocked).toEqual({ ok: false, code: "invite_revoked" });
    const [stillRemoved] = await getDb().select().from(memberships).where(eq(memberships.userId, partner.userId));
    expect(stillRemoved?.removedAt).not.toBeNull();
    expect(stillRemoved?.role).toBe("partner");

    const again = await inviteMember(buyer.id, created.searchId, "partner@example.com", "realtor");
    expect(again).toMatchObject({ ok: true, emailDelivered: true });
    if (!again.ok || !("invitationId" in again) || typeof again.invitationId !== "string") return;
    const fresh = latestInvite(mailer.sent, "partner@example.com");
    expect(fresh).not.toBe(original);
    const restored = await acceptInvite(partner.userId, fresh);
    expect(restored).toEqual({ ok: true, searchId: created.searchId });
    const [membership] = await getDb().select().from(memberships).where(eq(memberships.userId, partner.userId));
    expect(membership?.removedAt).toBeNull();
    expect(membership?.role).toBe("realtor");
    const [restoredInvite] = await getDb().select().from(invitations).where(eq(invitations.id, again.invitationId));
    expect(restoredInvite?.acceptedAt).not.toBeNull();
    const [originalRow] = await getDb().select().from(invitations).where(eq(invitations.id, invited.invitationId));
    expect(originalRow?.revokedAt).toBeNull();
    expect(originalRow?.acceptedAt).not.toBeNull();
  });

  it("does not grant or restore access when the accept update matches nothing", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok) return;
    const original = latestInvite(mailer.sent, "partner@example.com");
    const partner = await signIn("partner@example.com", mailer);
    const grant = await signIn("grant@example.com", mailer);
    expect((await acceptInvite(partner.userId, original)).ok).toBe(true);
    expect(await removeMember(buyer.id, created.searchId, partner.userId)).toEqual({ ok: true });

    const restoreToken = "b".repeat(64);
    const grantToken = "c".repeat(64);
    const restoreHash = sha256(restoreToken);
    const grantHash = sha256(grantToken);
    const expiresAt = new Date(Date.now() + 86_400_000);
    await getDb().insert(invitations).values([
      {
        searchId: created.searchId,
        email: "partner@example.com",
        role: "partner",
        tokenHash: restoreHash,
        invitedByUserId: buyer.id,
        expiresAt,
      },
      {
        searchId: created.searchId,
        email: "grant@example.com",
        role: "realtor",
        tokenHash: grantHash,
        invitedByUserId: buyer.id,
        expiresAt,
      },
    ]);

    // One PGlite transaction cannot interleave a second connection, so revoke on
    // this transaction immediately before the conditional accept update runs.
    type Prepared = {
      execute: (values?: Record<string, unknown>) => Promise<unknown>;
      queryString: string;
      client: { query: (text: string, params?: unknown[]) => Promise<unknown> };
    };
    const prepared = PglitePreparedQuery.prototype as unknown as Prepared;
    const originalExecute = prepared.execute;
    let targetHash = "";
    prepared.execute = async function (this: Prepared, values) {
      const accepting =
        targetHash.length > 0 &&
        this.queryString.includes('update "invitations"') &&
        this.queryString.includes('"accepted_at"');
      if (accepting) {
        const hash = targetHash;
        targetHash = "";
        await this.client.query(
          "update invitations set revoked_at = now() where token_hash = $1 and accepted_at is null and revoked_at is null",
          [hash],
        );
      }
      return originalExecute.call(this, values);
    };
    try {
      targetHash = restoreHash;
      expect(await acceptInvite(partner.userId, restoreToken)).toEqual({ ok: false, code: "invite_revoked" });
      targetHash = grantHash;
      expect(await acceptInvite(grant.userId, grantToken)).toEqual({ ok: false, code: "invite_revoked" });
    } finally {
      prepared.execute = originalExecute;
    }

    const restored = await getDb().select().from(memberships).where(eq(memberships.userId, partner.userId));
    expect(restored).toHaveLength(1);
    expect(restored[0]?.removedAt).not.toBeNull();
    const [restoreInvite] = await getDb().select().from(invitations).where(eq(invitations.tokenHash, restoreHash));
    expect(restoreInvite?.acceptedAt).toBeNull();
    expect(restoreInvite?.revokedAt).not.toBeNull();

    const granted = await getDb().select().from(memberships).where(eq(memberships.userId, grant.userId));
    expect(granted).toHaveLength(0);
    const [grantInvite] = await getDb().select().from(invitations).where(eq(invitations.tokenHash, grantHash));
    expect(grantInvite?.acceptedAt).toBeNull();
    expect(grantInvite?.revokedAt).not.toBeNull();
  });

  it("lists only unexpired pending invitations", async () => {
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const expiresAt = new Date(Date.now() + 86_400_000);
    await getDb().insert(invitations).values([
      {
        searchId: created.searchId,
        email: "live@example.com",
        role: "partner",
        tokenHash: sha256("d".repeat(64)),
        invitedByUserId: buyer.id,
        expiresAt,
      },
      {
        searchId: created.searchId,
        email: "expired@example.com",
        role: "realtor",
        tokenHash: sha256("e".repeat(64)),
        invitedByUserId: buyer.id,
        expiresAt: new Date(Date.now() - 1000),
      },
    ]);
    const pending = await listPendingInvites(created.searchId);
    expect(pending.map((invite) => invite.email)).toEqual(["live@example.com"]);
  });

  it("sends a magic link for a pending invite or an accepted member who is off the allowlist", async () => {
    const { mailer } = await resetApp();
    process.env.SIGNUP_ALLOWLIST = "buyer@example.com";
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const invited = await inviteMember(buyer.id, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const raw = latestInvite(mailer.sent, "partner@example.com");

    const before = mailer.sent.length;
    const pendingLink = await requestMagicLink({
      email: "partner@example.com",
      origin,
      callbackUrl: "/",
    });
    expect(pendingLink).toEqual({ ok: true, code: "check_email" });
    expect(mailer.sent.length).toBe(before + 1);
    expect(await dispatchCount("partner@example.com")).toBe(1);

    const strangerBefore = mailer.sent.length;
    const stranger = await requestMagicLink({
      email: "stranger@example.com",
      origin,
      callbackUrl: "/",
    });
    // docs/specs/sign-in-and-account.md § Sign in: a stranger hears no_access.
    expect(stranger).toEqual({ ok: false, code: "no_access" });
    expect(mailer.sent.length).toBe(strangerBefore);
    expect(await dispatchCount("stranger@example.com")).toBe(0);

    const tampered = new FormData();
    tampered.set("token", raw);
    tampered.set("email", "attacker@example.com");
    const sentTo = mailer.sent.length;
    await redirectPath(() => sendInviteMagicLinkAction(tampered));
    const magic = mailer.sent.slice(sentTo).find((message) => message.subject === "Sign in to Realti");
    expect(magic?.to).toBe("partner@example.com");
    const callback = new URL(magic?.text.match(/https?:\/\/\S+/)?.[0] ?? "").searchParams.get("callbackURL");
    expect(callback).toBe(`/invite/${raw}`);
    expect(callback ?? "").not.toMatch(/^https?:/i);

    const partner = await signIn("partner@example.com", mailer);
    expect((await acceptInvite(partner.userId, raw)).ok).toBe(true);
    const signOut = new FormData();
    signOut.set("token", raw);
    expect(await redirectPath(() => signOutOfInviteAction(signOut))).toBe(`/invite/${raw}`);
    expect(await getSession()).toBeNull();

    const afterSignOut = mailer.sent.length;
    const memberLink = await requestMagicLink({
      email: "partner@example.com",
      origin,
      callbackUrl: "/",
    });
    expect(memberLink).toEqual({ ok: true, code: "check_email" });
    expect(mailer.sent.length).toBe(afterSignOut + 1);
    expect(await dispatchCount("partner@example.com")).toBeGreaterThan(1);
  });

  it("renames for the buyer only and stores a blank display name as null", async () => {
    const { mailer } = await resetApp();
    const buyer = await signIn("buyer@example.com", mailer);
    const created = await createSearch(buyer.userId, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await renameSearch(buyer.userId, created.searchId, "  Pine Street  ")).toMatchObject({ ok: true });
    expect(await renameSearch(buyer.userId, created.searchId, " \n\t ")).toEqual({
      ok: false,
      code: "validation",
    });
    expect(await setDisplayName(buyer.userId, "  Ada  ")).toEqual({ ok: true });
    const [named] = await getDb().select().from(user).where(eq(user.id, buyer.userId));
    expect(named?.name).toBe("Ada");
    expect(await setDisplayName(buyer.userId, "   ")).toEqual({ ok: true });
    const [cleared] = await getDb().select().from(user).where(eq(user.id, buyer.userId));
    expect(cleared?.name).toBeNull();
    expect(await setDisplayName(buyer.userId, "a".repeat(81))).toEqual({ ok: false, code: "validation" });

    const invited = await inviteMember(buyer.userId, created.searchId, "partner@example.com", "partner");
    expect(invited.ok).toBe(true);
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") return;
    const raw = latestInvite(mailer.sent, "partner@example.com");
    const partner = await signIn("partner@example.com", mailer);
    expect((await acceptInvite(partner.userId, raw)).ok).toBe(true);
    expect(await renameSearch(partner.userId, created.searchId, "Hijack")).toEqual({
      ok: false,
      code: "forbidden",
    });

    const page = await MembersPage({
      params: Promise.resolve({ searchId: created.searchId }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("Pine Street");
    expect(html).not.toContain('id="rename-search"');
    expect(html).not.toContain('id="invite-email"');
    expect(html).toContain("partner@example.com");
    // docs/specs/ui-overhaul.md § People: the rename moves to Search settings, sign out to the
    // account menu. Partners still see the name as text and no rename input.
    const partnerSettings = renderToStaticMarkup(
      await SettingsPage({ params: Promise.resolve({ searchId: created.searchId }) }),
    );
    expect(partnerSettings).toContain("Pine Street");
    expect(partnerSettings).not.toContain('id="rename-search"');

    setTestRequestHeaders(new Headers());
    await signIn("buyer@example.com", mailer);
    const buyerSettings = renderToStaticMarkup(
      await SettingsPage({ params: Promise.resolve({ searchId: created.searchId }) }),
    );
    expect(buyerSettings).toContain('id="rename-search"');
    const blank = new FormData();
    blank.set("searchId", created.searchId);
    blank.set("name", " ");
    expect(await renameSearchAction(null, blank)).toMatchObject({ ok: false, code: "validation", field: "name" });
    const buyerPage = renderToStaticMarkup(
      await MembersPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(buyerPage).toContain("partner@example.com");
    expect(buyerPage).not.toContain('id="rename-search"');
  });
});
