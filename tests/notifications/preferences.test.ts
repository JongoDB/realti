import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { memberships, notificationPreferences, notificationUsers } from "../../lib/db/schema";
import { savePreferences, stopOptionalEmail, resumeOptionalEmail } from "../../lib/notifications/preferences";
import { signUnsubscribe, verifyUnsubscribe } from "../../lib/notifications/unsubscribe";
import { GET, HEAD, POST } from "../../app/api/email/unsubscribe/[token]/route";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/notifications.md", () => {
  beforeEach(async () => { await resetApp(); });
  async function fixture() {
    const owner = await insertUser("owner@example.com");
    const created = await createSearch(owner.id, "Private search");
    if (!created.ok) throw new Error("fixture");
    return { owner, searchId: created.searchId };
  }
  it("records affirmative consent only for the actor, clears copies and retains opt-outs on rejoin", async () => {
    const { owner, searchId } = await fixture();
    const { getDb } = await import("../../lib/db/client"); const db = getDb();
    expect(await savePreferences(null, searchId, { reminders: true, digest: false, copies: false })).toMatchObject({ ok: false });
    expect(await savePreferences(owner.id, searchId, { reminders: true, digest: true, copies: true })).toMatchObject({ ok: true });
    let [pref] = await db.select().from(notificationPreferences);
    expect(pref).toMatchObject({ reminders: true, digest: true, copies: true, reminderCopyVersion: 1, digestCopyVersion: 1 });
    expect(pref.remindersEnabledAt).toBeInstanceOf(Date);
    await savePreferences(owner.id, searchId, { reminders: false, digest: false, copies: false });
    await db.update(memberships).set({ createdAt: new Date(Date.now() + 1000) }).where(eq(memberships.userId, owner.id));
    [pref] = await db.select().from(notificationPreferences);
    expect(pref).toMatchObject({ reminders: false, digest: false, copies: false });
    await stopOptionalEmail(owner.id);
    expect(await savePreferences(owner.id, searchId, { reminders: true, digest: false, copies: false })).toMatchObject({ ok: false });
    await resumeOptionalEmail(owner.id);
    expect((await db.select().from(notificationUsers))[0].stopAll).toBe(false);
    expect((await db.select().from(notificationPreferences))[0].reminders).toBe(false);
  });
  it("GET and HEAD are scanner-safe; one-click POST and global stop require no session or JS", async () => {
    const { owner, searchId } = await fixture();
    await savePreferences(owner.id, searchId, { reminders: true, digest: true, copies: true });
    const { getDb } = await import("../../lib/db/client"); const db = getDb();
    const [pref] = await db.select().from(notificationPreferences);
    const token = signUnsubscribe({ preferenceId: pref.id, kinds: "both", issuedAt: new Date() });
    const ctx = { params: Promise.resolve({ token }) };
    const url = `http://localhost:3000/api/email/unsubscribe/${token}`;
    const get = await GET(new Request(url), ctx);
    expect(get.status).toBe(200);
    expect(await get.text()).toContain("Stop all optional Realti email");
    expect((await HEAD()).status).toBe(200);
    expect((await db.select().from(notificationPreferences))[0].reminders).toBe(true);
    for (const form of [new URLSearchParams({ "List-Unsubscribe": "One-Click" }), (() => { const form = new FormData(); form.set("List-Unsubscribe", "One-Click"); return form; })()]) {
      expect((await POST(new Request(url, { method: "POST", body: form }), ctx)).status).toBe(200);
    }
    expect((await db.select().from(notificationPreferences))[0]).toMatchObject({ reminders: false, digest: false, copies: false });
    await POST(new Request(url, { method: "POST", body: new URLSearchParams({ action: "all" }) }), ctx);
    expect((await db.select().from(notificationUsers))[0].stopAll).toBe(true);
  });
  it("signatures expire exactly at 90 days, authorize disable only, and rotate independently of auth/hash keys", async () => {
    const issuedAt = new Date("2026-11-12T12:00:00Z");
    const token = signUnsubscribe({ preferenceId: crypto.randomUUID(), kinds: "reminders", issuedAt });
    expect(verifyUnsubscribe(token, new Date(issuedAt.getTime() + 90 * 86400000 - 1))).not.toBeNull();
    expect(verifyUnsubscribe(token, new Date(issuedAt.getTime() + 90 * 86400000))).toBeNull();
    expect(verifyUnsubscribe(token.slice(0, -1) + "!", issuedAt)).toBeNull();
    const old = process.env.MAIL_UNSUBSCRIBE_KEY!;
    vi.stubEnv("MAIL_HASH_KEY", "changed independently"); vi.stubEnv("AUTH_SECRET", "unchanged sessions are owner-owned");
    expect(verifyUnsubscribe(token, issuedAt)).not.toBeNull();
    const ring = JSON.parse(old); ring.keys.test2 = "second-synthetic-unsubscribe-key-123456789"; ring.active = "test2";
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify(ring));
    expect(verifyUnsubscribe(token, issuedAt)).not.toBeNull();
    vi.unstubAllEnvs();
  });
});
