import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "../../app/notifications/page";
import { getDb } from "../../lib/db/client";
import { homes, memberships, notificationRuntime, plans, searchChanges, steps } from "../../lib/db/schema";
import * as sources from "../../lib/notifications/digest-sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { textContent } from "../helpers/html";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
describe("docs/specs/notifications.md — What's new and explicit preferences page", () => {
  let actor: string, searchId: string;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    const { mailer } = await resetApp(); actor = (await signIn("digest-page@example.com", mailer)).userId;
    const search = await createSearch(actor, "PRIVATE-SEARCH-CANARY"); if (!search.ok) throw new Error("fixture search failed"); searchId = search.searchId;
    await getDb().update(memberships).set({ createdAt: new Date("2026-09-01Z") }).where(eq(memberships.searchId, searchId));
    const capture = { captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-10-01Z") };
    await getDb().insert(notificationRuntime).values({ id: 1, ...capture }).onConflictDoUpdate({ target: notificationRuntime.id, set: capture });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  const html = async (scope = searchId) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ searchId: scope }) }));

  it("shows explicit digest consent, complete period counts, guarded links and global stop-all without source payloads", async () => {
    const [home] = await getDb().insert(homes).values({ searchId, source: "other", sourceUrl: "https://example.com/page", canonicalUrl: "https://example.com/page", savedByUserId: actor }).returning();
    await getDb().insert(searchChanges).values({ searchId, kind: "home.updated", homeId: home.id, originId: crypto.randomUUID(), captureGeneration: 1, occurredAt: new Date("2026-11-26T12:00Z") });
    const page = await html();
    expect(page).toContain("Weekly email digest"); expect(page).toContain("Get a weekly count of changes you can see. Details stay in realti.");
    expect(textContent(page)).toContain("What's new"); expect(page).toContain("Earlier changes: Not on file");
    expect(page).toContain("Homes changed: 1"); expect(page).toContain(`/s/${searchId}/homes/${home.id}`);
    expect(page).toContain("Stop all optional Realti email"); expect(page).not.toContain("PRIVATE-SEARCH-CANARY");
  });
  it("keeps family digest controls and home updates while excluding Plan controls and Step details", async () => {
    await getDb().update(memberships).set({ role: "family" }).where(eq(memberships.searchId, searchId));
    const [plan] = await getDb().select().from(plans).where(eq(plans.searchId, searchId));
    const [step] = await getDb().insert(steps).values({ planId: plan.id, title: "PRIVATE-FAMILY-STEP-CANARY", reason: "Hidden", domain: "general", ownerRole: "buyer", sourceKind: "manual" }).returning();
    await getDb().insert(searchChanges).values({ searchId, kind: "step.created", stepId: step.id, originId: step.id, captureGeneration: 1, occurredAt: new Date("2026-11-26T12:00Z") });
    const page = await html();
    expect(page).toContain('name="digest"'); expect(page).not.toContain('name="reminders"'); expect(page).not.toContain('name="copies"');
    expect(page).not.toContain("PRIVATE-FAMILY-STEP-CANARY"); expect(page).not.toContain(step.id);
  });
  it("reports a feed failure without private details or false no-changes and retains the preference form", async () => {
    vi.spyOn(sources, "readDigestCandidates").mockRejectedValueOnce(new Error("PRIVATE-QUERY-CANARY"));
    const page = await html();
    expect(textContent(page)).toContain("We couldn't load updates. Try again"); expect(page).toContain('name="digest"');
    expect(page).not.toContain("No changes in this period"); expect(page).not.toContain("PRIVATE-QUERY-CANARY");
  });
  it("labels missing capture as not on file rather than a known empty period", async () => {
    await getDb().update(notificationRuntime).set({ captureProtocol: null, captureGeneration: null, captureStartedAt: null }).where(eq(notificationRuntime.id, 1));
    const page = await html();
    expect(page).toContain("Earlier changes: Not on file"); expect(page).not.toContain("No changes in this period");
  });
  it("does not present access-truncated empty periods as known no changes", async () => {
    await getDb().update(memberships).set({ createdAt: new Date("2026-11-20T00:00:00.123Z") }).where(eq(memberships.searchId, searchId));
    const page = textContent(await html());
    expect(page.match(/No changes in this period/g)).toHaveLength(1);
    expect(page).toContain("Only changes recorded during your current access are included.");
  });
  it("conceals a forged selected search while retaining only the viewer's global email controls", async () => {
    const stranger = await insertUser("private-other-scope@example.com"), search = await createSearch(stranger.id, "PRIVATE-OTHER-SEARCH-CANARY");
    if (!search.ok) throw new Error("fixture other search failed");
    const page = await html(search.searchId);
    expect(page).not.toContain('name="digest"'); expect(page).not.toContain("PRIVATE-OTHER-SEARCH-CANARY");
    expect(page).toContain("Stop all optional Realti email");
  });
});
