import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as actions from "../../app/notifications/actions";
import { getDb } from "../../lib/db/client";
import { memberships, notificationPreferences } from "../../lib/db/schema";
import * as preferences from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { setTestRequestHeaders } from "../helpers/request-headers";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

describe("docs/specs/notifications.md — explicit combined digest consent", () => {
  let actor: { userId: string; email: string }, searchId: string;
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    vi.restoreAllMocks(); cache.revalidatePath.mockClear();
    const { mailer } = await resetApp();
    actor = await signIn("digest-owner@example.com", mailer);
    const search = await createSearch(actor.userId, "PRIVATE-SEARCH-CANARY");
    if (!search.ok) throw new Error("fixture search failed");
    searchId = search.searchId;
  });
  const read = async () => (await getDb().select().from(notificationPreferences))[0];
  const save = (input: unknown, scope = searchId) => actions.saveNotificationPreferencesAction(scope, input);

  it("renders independent unchecked consents and exact digest notice without subscribing on render", async () => {
    const { DigestPreferencesForm } = await import("../../app/notifications/digest-preferences-form");
    const html = renderToStaticMarkup(createElement(DigestPreferencesForm, { searchId, reminders: false, digest: false, copies: false,
      canCopy: true, remindersAllowed: true, stopAll: false }));
    expect(html).toContain("Weekly email digest");
    expect(html).toContain("Get a weekly count of changes you can see. Details stay in realti.");
    expect(html).toContain("Emails run once a day and may arrive late or not arrive.");
    const controls = [...html.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map(match => match[0]);
    expect(controls).toHaveLength(3);
    expect(controls.every(control => !control.includes("checked="))).toBe(true);
    expect(html).not.toContain('type="hidden"');
    expect(await read()).toBeUndefined();
  });

  it("saves only the session actor's affirmative values with foundation evidence and a safe response", async () => {
    expect(await save({ reminders: true, copies: true, digest: true })).toEqual({ ok: true });
    expect(await read()).toMatchObject({ searchId, userId: actor.userId, reminders: true, copies: true, digest: true,
      reminderCopyVersion: 1, digestCopyVersion: 1 });
    expect((await read()).digestEnabledAt).toBeInstanceOf(Date);
    expect((await read()).remindersEnabledAt).toBeInstanceOf(Date);
    expect(cache.revalidatePath).toHaveBeenCalledWith("/notifications");
  });

  it("enables the digest independently and does not implicitly enable reminders or household copies", async () => {
    expect(await save({ reminders: false, copies: false, digest: true })).toEqual({ ok: true });
    expect(await read()).toMatchObject({ reminders: false, copies: false, digest: true, remindersEnabledAt: null, reminderCopyVersion: null });
    expect(await save({ reminders: false, copies: false, digest: false })).toEqual({ ok: true });
    expect(await read()).toMatchObject({ reminders: false, copies: false, digest: false, digestEnabledAt: null, digestCopyVersion: null });
  });

  it("requires all three booleans and rejects forged identity and hidden scope fields without writes", async () => {
    for (const input of [{ reminders: false, copies: false }, { reminders: false, copies: false, digest: "true" },
      { reminders: false, copies: false, digest: true, userId: "forged" },
      { reminders: false, copies: false, digest: true, searchId }, null]) {
      expect(await save(input)).toMatchObject({ ok: false, code: "validation" });
    }
    expect(await save({ reminders: false, copies: false, digest: true }, "bad")).toMatchObject({ ok: false, code: "validation" });
    expect(await read()).toBeUndefined();
  });

  it("keeps family digest consent separate from forbidden Plan reminders and household copies", async () => {
    await getDb().update(memberships).set({ role: "family" }).where(eq(memberships.userId, actor.userId));
    expect(await save({ reminders: false, copies: false, digest: true })).toEqual({ ok: true });
    expect(await save({ reminders: true, copies: false, digest: true })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await save({ reminders: false, copies: true, digest: true })).toMatchObject({ ok: false, code: "forbidden" });
    const { DigestPreferencesForm } = await import("../../app/notifications/digest-preferences-form");
    const html = renderToStaticMarkup(createElement(DigestPreferencesForm, { searchId, reminders: false, digest: true, copies: false,
      canCopy: false, remindersAllowed: false, stopAll: false }));
    expect(html).toContain('name="digest"');
    expect(html).not.toContain('name="copies"');
    expect(html).not.toContain('name="reminders"');
    expect(await read()).toMatchObject({ reminders: false, copies: false, digest: true });
  });

  it("does not revive stale digest consent on a reminder-only choice after rejoining", async () => {
    await preferences.savePreferences(actor.userId, searchId, { reminders: false, copies: false, digest: true });
    await getDb().delete(memberships).where(and(eq(memberships.searchId, searchId), eq(memberships.userId, actor.userId)));
    await getDb().insert(memberships).values({ searchId, userId: actor.userId, role: "buyer" });
    expect(await save({ reminders: true, copies: false, digest: false })).toEqual({ ok: true });
    expect(await read()).toMatchObject({ reminders: true, digest: false, digestEnabledAt: null, digestCopyVersion: null });
  });

  it("reauthorizes current membership and rejects unrelated scopes or missing sessions", async () => {
    const other = await insertUser("digest-other@example.com"), search = await createSearch(other.id, "PRIVATE-OTHER-SEARCH");
    if (!search.ok) throw new Error("fixture other search failed");
    expect(await save({ reminders: false, copies: false, digest: true }, search.searchId)).toMatchObject({ ok: false, code: "not_found" });
    await getDb().update(memberships).set({ removedAt: new Date() }).where(and(eq(memberships.searchId, searchId), eq(memberships.userId, actor.userId)));
    expect(await save({ reminders: false, copies: false, digest: true })).toMatchObject({ ok: false, code: "not_found" });
    setTestRequestHeaders(new Headers());
    expect(await save({ reminders: false, copies: false, digest: true })).toMatchObject({ ok: false, code: "unauthenticated" });
    expect(await read()).toBeUndefined();
  });

  it("keeps stop-all authoritative and reports storage failures without private details or false success", async () => {
    await preferences.stopOptionalEmail(actor.userId);
    expect(await save({ reminders: false, copies: false, digest: true })).toMatchObject({ ok: false, code: "forbidden" });
    await preferences.resumeOptionalEmail(actor.userId);
    vi.spyOn(preferences, "savePreferences").mockRejectedValueOnce(new Error("PRIVATE-STORAGE-CANARY"));
    expect(await save({ reminders: false, copies: false, digest: true })).toEqual({ ok: false, code: "failed" });
    expect(await read()).toBeUndefined();
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });
});
