import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { notificationPreferences, notificationUsers } from "../../lib/db/schema";
import * as preferences from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { buttonNames, elements, links } from "../helpers/html";
import { redirectPath } from "../helpers/redirect";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

async function page(status?: string) {
  const { default: PreferencesPage } = await import("../../app/notifications/page");
  return PreferencesPage({ searchParams: Promise.resolve(status ? { status } : {}) });
}

describe("docs/specs/notifications.md: authenticated Email preferences (55a)", () => {
  let actor: { userId: string; email: string };
  beforeEach(async () => {
    vi.restoreAllMocks();
    cache.revalidatePath.mockClear();
    const { mailer } = await resetApp();
    actor = await signIn("buyer@example.com", mailer);
  });

  it("requires a session for the page and both actions, preserving the Email preferences destination", async () => {
    const { stopOptionalEmailAction, resumeOptionalEmailAction } = await import("../../app/notifications/actions");
    setTestRequestHeaders(new Headers());
    expect(await redirectPath(() => page())).toBe("/login?callbackUrl=/notifications");
    for (const action of [stopOptionalEmailAction, resumeOptionalEmailAction]) {
      expect(await redirectPath(() => action(new FormData()))).toBe("/login?callbackUrl=/notifications");
    }
    expect(await getDb().select().from(notificationUsers)).toEqual([]);
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("renders the account frame and an own-scope selector without subscribing or disclosing search names", async () => {
    const search = await createSearch(actor.userId, "PRIVATE-SEARCH-CANARY");
    if (!search.ok) throw new Error("fixture search");
    const html = renderToStaticMarkup(await page());
    expect(elements(html, "h1").map(h => h.text)).toEqual(["Email preferences"]);
    expect(links(html)).toEqual(expect.arrayContaining([{ name: "Account", href: "/account" }]));
    expect(buttonNames(html)).toContain("Stop all optional Realti email");
    expect(html).toContain("Sign-in, invitation and offer-request emails are separate.");
    expect(html).not.toContain("PRIVATE-SEARCH-CANARY");
    expect(html).toContain(`value="${search.searchId}"`);
    expect(await getDb().select().from(notificationUsers)).toEqual([]);
    expect(await getDb().select().from(notificationPreferences)).toEqual([]);
  });

  it("stops only the signed-in user's subscriptions, then resumes without restoring any opt-in", async () => {
    const { stopOptionalEmailAction, resumeOptionalEmailAction } = await import("../../app/notifications/actions");
    const search = await createSearch(actor.userId, "Private search");
    const other = await insertUser("other@example.com");
    const otherSearch = await createSearch(other.id, "Other search");
    if (!search.ok || !otherSearch.ok) throw new Error("fixture searches");
    for (const [userId, searchId] of [[actor.userId, search.searchId], [other.id, otherSearch.searchId]]) {
      expect(await preferences.savePreferences(userId, searchId, { reminders: true, digest: true, copies: true })).toMatchObject({ ok: true });
    }
    const forged = new FormData(); forged.set("userId", other.id);
    expect(await redirectPath(() => stopOptionalEmailAction(forged))).toBe("/notifications?status=updated");
    const db = getDb();
    expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, actor.userId)))[0].stopAll).toBe(true);
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, actor.userId)))[0]).toMatchObject({ reminders: false, digest: false, copies: false });
    expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, other.id)))[0].stopAll).toBe(false);
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, other.id)))[0]).toMatchObject({ reminders: true, digest: true, copies: true });
    let html = renderToStaticMarkup(await page("updated"));
    expect(buttonNames(html)).toContain("Resume optional email");
    expect(html).toContain("All optional Realti email is stopped.");
    expect(elements(html, "p").filter(p => p.attrs.role === "status").map(p => p.text)).toContain("Email preferences updated.");
    expect(await redirectPath(() => resumeOptionalEmailAction(forged))).toBe("/notifications?status=updated");
    expect((await db.select().from(notificationUsers).where(eq(notificationUsers.userId, actor.userId)))[0].stopAll).toBe(false);
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, actor.userId)))[0]).toMatchObject({ reminders: false, digest: false, copies: false });
    html = renderToStaticMarkup(await page());
    expect(buttonNames(html)).toContain("Stop all optional Realti email");
    expect(html).toContain("Resuming does not restore subscriptions.");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/notifications");
  });

  it("shows an actionable error when a preference update fails, without claiming success", async () => {
    const { stopOptionalEmailAction } = await import("../../app/notifications/actions");
    vi.spyOn(preferences, "stopOptionalEmail").mockRejectedValueOnce(new Error("synthetic database failure"));
    expect(await redirectPath(() => stopOptionalEmailAction(new FormData()))).toBe("/notifications?status=error");
    const html = renderToStaticMarkup(await page("error"));
    expect(elements(html, "p").filter(p => p.attrs.role === "alert").map(p => p.text)).toEqual(["We couldn't update email preferences. Try again."]);
    expect(buttonNames(html)).toContain("Stop all optional Realti email");
    expect(html).not.toContain("Email preferences updated.");
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });
});
