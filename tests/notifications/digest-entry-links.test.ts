import { isValidElement, type ReactNode } from "react";
import { AccountMenu } from "../../components/realti/account-menu";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "../../app/s/[searchId]/settings/page";
import Page from "../../app/notifications/page";
import { getDb } from "../../lib/db/client";
import { memberships, notificationPreferences } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp, insertUser } from "../helpers/db";
import { signIn } from "../helpers/session";
import { links, textContent } from "../helpers/html";

describe("docs/specs/notifications.md — What's new entry points", () => {
  let actor: string, searchId: string;
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    const { mailer } = await resetApp(); actor = (await signIn("digest-entry@example.com", mailer)).userId;
    const search = await createSearch(actor, "PRIVATE-SCOPE-NAME-CANARY"); if (!search.ok) throw new Error("fixture search failed"); searchId = search.searchId;
  });
  it.each(["buyer", "partner", "family", "realtor"])("keeps Email preferences and adds What's new for every %s member who can open settings", async role => {
    await getDb().update(memberships).set({ role }).where(eq(memberships.userId, actor));
    const html = renderToStaticMarkup(await SettingsPage({ params: Promise.resolve({ searchId }) }));
    expect(links(html)).toContainEqual({ name: "What's new", href: `/notifications?searchId=${searchId}#updates` });
    expect(links(html)).toContainEqual({ name: "Email preferences", href: `/notifications?searchId=${searchId}` });
  });
  it("targets the real scope chooser from the generic account menu and retains the scoped updates anchor", async () => {
    function hrefs(node: ReactNode): string[] {
      if (Array.isArray(node)) return node.flatMap(hrefs);
      if (!isValidElement<{ href?: string; children?: ReactNode }>(node)) return [];
      return [...(typeof node.props.href === "string" ? [node.props.href] : []), ...hrefs(node.props.children)];
    }
    const generic = hrefs(AccountMenu({ user: { id: actor, email: "digest-entry@example.com" } })).find(href => href.startsWith("/notifications#"));
    expect(generic).toBeDefined();
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(`id="${generic!.split("#")[1]}"`);
    expect(hrefs(AccountMenu({ user: { id: actor, email: "digest-entry@example.com" }, searchId }))).toContain(`/notifications?searchId=${searchId}#updates`);
  });
  it("offers only current authorized scope choices without aggregating a cross-search inbox or subscribing", async () => {
    const other = await insertUser("entry-other@example.com"), otherSearch = await createSearch(other.id, "PRIVATE-OTHER-SCOPE-CANARY");
    if (!otherSearch.ok) throw new Error("fixture other search failed");
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(textContent(html)).toContain("Choose updates"); expect(html).toContain('<select name="searchId"');
    expect(html).toContain(`value="${searchId}"`); expect(html).not.toContain(otherSearch.searchId);
    expect(html).not.toContain("PRIVATE-SCOPE-NAME-CANARY"); expect(html).not.toContain("PRIVATE-OTHER-SCOPE-CANARY");
    expect(html).not.toContain("Homes changed:"); expect(await getDb().select().from(notificationPreferences)).toEqual([]);
    await getDb().update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, actor));
    const removed = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(removed).not.toContain(`value="${searchId}"`);
  });
});
