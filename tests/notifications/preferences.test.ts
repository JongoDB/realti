import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { homes, memberships, notificationPreferences, notificationUsers, participants, searches } from "../../lib/db/schema";
import * as preferences from "../../lib/notifications/preferences";
import { accessEpochKey, notificationAccess, savePreferences, stopOptionalEmail, resumeOptionalEmail } from "../../lib/notifications/preferences";
import { createDeal } from "../../lib/deals/commands";
import { queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { envelopeFixture, fakeEligibility } from "./fixtures";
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
  it("keys consent only on membership and invite epoch, independently of participation and grant times", () => {
    const epoch = { membershipId: "member", inviteEpoch: "invite", grantedAt: "2026-11-01T00:00:00Z", participants: [] };
    expect(accessEpochKey({ ...epoch, grantedAt: "2026-11-02T00:00:00Z", participants: [{ id: "participant", dealId: "deal", grantedAt: "2026-11-02T00:00:00Z" }] })).toBe(accessEpochKey(epoch));
    expect(accessEpochKey({ ...epoch, membershipId: "rejoined" })).not.toBe(accessEpochKey(epoch));
    expect(accessEpochKey({ ...epoch, inviteEpoch: "reinvited" })).not.toBe(accessEpochKey(epoch));
    expect(accessEpochKey(null)).not.toBe(accessEpochKey(epoch));
  });
  it("keeps a realtor's opt-in and delivery eligibility when a buyer's new Deal auto-enrolls them", async () => {
    const { getDb } = await import("../../lib/db/client"); const db = getDb();
    const f = await envelopeFixture(1);
    const realtor = await insertUser("realtor@example.com");
    await db.insert(memberships).values({ searchId: f.searchId, userId: realtor.id, role: "realtor" });
    const consent = await savePreferences(realtor.id, f.searchId, { reminders: true, digest: true, copies: false });
    if (!consent.ok) throw new Error("fixture consent");
    const [home] = await db.insert(homes).values({ searchId: f.searchId, savedByUserId: f.owner.id, source: "other", sourceUrl: "https://example.com/home", canonicalUrl: "https://example.com/home" }).returning();
    expect(await createDeal(f.owner.id, f.searchId, { homeId: home.id, effectiveOn: "2026-11-01" })).toMatchObject({ ok: true });
    expect(await db.select().from(participants).where(eq(participants.userId, realtor.id))).toHaveLength(1);
    const access = await db.transaction(tx => notificationAccess(tx, realtor.id, f.searchId));
    expect(accessEpochKey(access?.epoch)).toBe(accessEpochKey(consent.preference.accessEpoch));
    const envelope = await queueDailyEnvelope({ ...f, userId: realtor.id }, { evaluate: fakeEligibility(), now: () => new Date() });
    expect(envelope).toMatchObject({ userId: realtor.id, reminders: true, state: "pending" });
    const saved = await savePreferences(realtor.id, f.searchId, { reminders: true, digest: true, copies: false });
    expect(saved).toMatchObject({ ok: true, preference: { remindersEnabledAt: consent.preference.remindersEnabledAt, digestEnabledAt: consent.preference.digestEnabledAt } });
  });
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
  it("GET renders unavailable copy when preference lookup fails", async () => {
    const token = signUnsubscribe({ preferenceId: crypto.randomUUID(), kinds: "both", issuedAt: new Date() });
    const lookup = vi.spyOn(preferences, "preferenceExists").mockRejectedValueOnce(new Error("PRIVATE_DATABASE_CANARY"));
    const logs = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const result = await GET(new Request("http://localhost:3000/api/email/unsubscribe/synthetic"), { params: Promise.resolve({ token }) });
      expect(result.status).toBe(200);
      const html = await result.text();
      expect(html).toContain("We couldn't update email preferences. Try again.");
      expect(html).toContain('<a href="/notifications">Email preferences</a>');
      expect(html).not.toContain("PRIVATE_DATABASE_CANARY");
      expect(html).not.toContain("<form");
      const records = logs.mock.calls.map(([line]) => JSON.parse(String(line)));
      expect(records).toEqual([{ level: "warn", event: "notification.failed", msg: "Notification failed", reason: "preference_read_failed" }]);
      expect(JSON.stringify(records)).not.toContain(token);
      expect(JSON.stringify(records)).not.toContain("PRIVATE_DATABASE_CANARY");
    } finally { lookup.mockRestore(); logs.mockRestore(); }
  });
  it.each(["preference", "search"])("a deleted %s leaves its token unavailable and cannot stop a replacement subscription", async deletion => {
    const { owner, searchId } = await fixture();
    const { getDb } = await import("../../lib/db/client"); const db = getDb();
    const saved = await savePreferences(owner.id, searchId, { reminders: true, digest: true, copies: true });
    if (!saved.ok) throw new Error("fixture consent");
    const token = signUnsubscribe({ preferenceId: saved.preference.id, kinds: "both", issuedAt: new Date() });
    if (deletion === "preference") await db.delete(notificationPreferences).where(eq(notificationPreferences.id, saved.preference.id));
    else await db.delete(searches).where(eq(searches.id, searchId));
    const remaining = deletion === "search" ? await createSearch(owner.id, "Another private search") : { ok: true, searchId };
    if (!remaining.ok) throw new Error("fixture remaining search");
    expect(await savePreferences(owner.id, remaining.searchId, { reminders: true, digest: true, copies: true })).toMatchObject({ ok: true });
    const ctx = { params: Promise.resolve({ token }) };
    const url = `http://localhost:3000/api/email/unsubscribe/${token}`;
    const html = await (await GET(new Request(url), ctx)).text();
    expect(html).toContain("This email preference link is unavailable.");
    expect(html).toContain('<a href="/notifications">Email preferences</a>');
    expect(html).not.toContain("<form");
    for (const body of [new URLSearchParams({ "List-Unsubscribe": "One-Click" }), new URLSearchParams({ action: "all" })]) {
      const result = await POST(new Request(url, { method: "POST", body }), ctx);
      expect(result.status).toBe(404);
      expect(await result.text()).toBe("This email preference link is unavailable.");
    }
    expect((await db.select().from(notificationUsers))[0].stopAll).toBe(false);
    const [replacement] = await db.select().from(notificationPreferences);
    expect(replacement.id).not.toBe(saved.preference.id);
    expect(replacement).toMatchObject({ reminders: true, digest: true, copies: true });
  });
  it.each(["invalid", "expired"])("returns POST 400 for an %s token while GET offers Email preferences without changing consent", async kind => {
    const { owner, searchId } = await fixture();
    const saved = await savePreferences(owner.id, searchId, { reminders: true, digest: true, copies: true });
    if (!saved.ok) throw new Error("fixture consent");
    const token = kind === "invalid" ? "invalid-token" : signUnsubscribe({ preferenceId: saved.preference.id, kinds: "both", issuedAt: new Date(Date.now() - 90 * 86400000 - 1000) });
    const ctx = { params: Promise.resolve({ token }) };
    const url = `http://localhost:3000/api/email/unsubscribe/${token}`;
    const result = await POST(new Request(url, { method: "POST", body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }) }), ctx);
    expect(result.status).toBe(400);
    expect(result.headers.get("location")).toBeNull();
    expect(await result.text()).toBe("This email preference link is unavailable.");
    const get = await GET(new Request(url), ctx);
    expect(get.status).toBe(200);
    expect(await get.text()).toContain('<a href="/notifications">Email preferences</a>');
    const { getDb } = await import("../../lib/db/client");
    expect((await getDb().select().from(notificationPreferences))[0]).toMatchObject({ reminders: true, digest: true, copies: true });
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
