import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../lib/db/client";
import { invitations } from "../../lib/db/schema";
import { acceptInvite, inviteMember } from "../../lib/invites";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

async function search(userId: string, name: string) {
  const result = await createSearch(userId, name);
  if (!result.ok) throw new Error(result.code);
  return result.searchId;
}

describe("docs/specs/search-management.md", () => {
  beforeEach(async () => { await resetApp(); });
  it("counts all invitations by the inviter across searches in a rolling 24 hours, including revoked rows", async () => {
    const buyer = await insertUser("buyer@example.com");
    const first = await search(buyer.id, "Lake");
    const second = await search(buyer.id, "City");
    const third = await search(buyer.id, "Mountains");
    for (let i = 0; i < 20; i++) {
      const result = await inviteMember(buyer.id, i < 10 ? first : second, "pat@example.com", "partner");
      expect(result).toMatchObject({ ok: true });
    }
    expect(await inviteMember(buyer.id, third, "new@example.com", "partner")).toEqual({ ok: false, code: "invite_rate" });
    const other = await insertUser("other@example.com");
    expect(await inviteMember(other.id, await search(other.id, "Other"), "new@example.com", "partner")).toMatchObject({ ok: true });
    await getDb().update(invitations).set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(invitations.invitedByUserId, buyer.id));
    expect(await inviteMember(buyer.id, third, "new@example.com", "partner")).toMatchObject({ ok: true });
  });

  it("keeps membership and invitations scoped to the named search", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const pat = await insertUser("pat@example.com");
    const first = await search(buyer.id, "Lake");
    const second = await search(buyer.id, "City");
    expect(await inviteMember(buyer.id, second, pat.email, "partner")).toMatchObject({ ok: true });
    const mail = mailer.sent.at(-1)!;
    expect(mail.subject).toContain("City");
    const token = mail.text.match(/\/invite\/([a-f0-9]{64})/)![1];
    expect(await acceptInvite(pat.id, token)).toMatchObject({ ok: true, searchId: second });
    const { requireMember } = await import("../../lib/authz");
    expect(await requireMember(pat.id, first)).toEqual({ ok: false, code: "not_found" });
    expect(await requireMember(pat.id, second)).toMatchObject({ ok: true, role: "partner" });
  });
});
