import { renderToStaticMarkup } from "react-dom/server";
import SettingsPage from "../../app/s/[searchId]/settings/page";
import HomePage from "../../app/page";
import { elements, textContent } from "../helpers/html";
import { signIn } from "../helpers/session";
import { redirectPath } from "../helpers/redirect";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireMember } from "../../lib/authz";
import { getDb } from "../../lib/db/client";
import { invitations, memberships, participants, steps } from "../../lib/db/schema";
import * as members from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { createDeal } from "../../lib/deals/commands";
import { withReadContext } from "../../lib/deals/context";
import { acceptInvite, inviteMember } from "../../lib/invites";
import { createHash } from "node:crypto";
import { ensurePlan } from "../../lib/plans/commands";
import { createStep } from "../../lib/steps/commands";
import { commandFixture } from "../deals/command-fixtures";
import { insertUser, resetApp } from "../helpers/db";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

describe("docs/specs/search-management.md", () => {
  beforeEach(resetApp);

  it("A partner who leaves loses access on the next request, and the buyer can't leave.", async () => {
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const search = await createSearch(buyer.id, "Our search");
    if (!search.ok) throw new Error(search.code);
    await getDb().insert(memberships).values({ searchId: search.searchId, userId: partner.id, role: "partner" });
    expect((await requireMember(partner.id, search.searchId)).ok).toBe(true);
    expect(members).toHaveProperty("leaveSearch");
    expect(await members.leaveSearch(partner.id, search.searchId)).toEqual({ ok: true });
    expect(await requireMember(partner.id, search.searchId)).toEqual({ ok: false, code: "not_found" });
    expect(await members.leaveSearch(buyer.id, search.searchId)).toEqual({ ok: false, code: "forbidden" });
    expect((await requireMember(buyer.id, search.searchId)).ok).toBe(true);
  });

  it.each(["family", "realtor"] as const)("a %s can leave, while strangers and removed members get not_found", async (role) => {
    const f = await commandFixture();
    const actor = f.people[role === "realtor" ? "agent" : role];
    expect(await members.leaveSearch(f.people.other, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await members.leaveSearch(null, f.search.id)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await members.leaveSearch(actor, "invalid")).toEqual({ ok: false, code: "not_found" });
    expect(await members.leaveSearch(actor, f.search.id)).toEqual({ ok: true });
    expect(await members.leaveSearch(actor, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect((await members.listMembers(f.search.id)).some(m => m.userId === actor)).toBe(false);
  });

  it("ends Deal participation, clears only unfinished assignments, revokes pending invites and logs member.left without mail", async () => {
    const { mailer } = await resetApp();
    const f = await commandFixture();
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-14" });
    if (!deal.ok) throw new Error(deal.code);
    const plan = await ensurePlan(f.search.id);
    if (!plan) throw new Error("plan");
    const work = await createStep(f.people.buyer, f.search.id, { dealId: deal.dealId, title: "Agent work", reason: "Discuss", domain: "general", ownerRole: "agent", assignedUserId: f.people.agent });
    if (!work.ok) throw new Error(work.code);
    const [done] = await f.db.insert(steps).values({ planId: plan.id, title: "Done", domain: "general", sourceKind: "manual", reason: "Discussed", ownerRole: "agent", assignedUserId: f.people.agent, status: "done", completedByUserId: f.people.buyer, completedAt: new Date(), createdByUserId: f.people.buyer }).returning();
    const token = "a".repeat(64);
    const [pending] = await f.db.insert(invitations).values({ searchId: f.search.id, email: "agent@example.com", role: "realtor", tokenHash: hashToken(token), invitedByUserId: f.people.buyer, expiresAt: new Date(Date.now() + 86400000) }).returning();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await members.leaveSearch(f.people.agent, f.search.id)).toEqual({ ok: true });
      expect(log.mock.calls.map(([entry]) => JSON.parse(String(entry)))).toContainEqual(expect.objectContaining({ event: "member.left", userId: f.people.agent, searchId: f.search.id }));
    } finally { log.mockRestore(); }
    expect(mailer.sent).toEqual([]);
    expect((await f.db.select().from(participants).where(eq(participants.userId, f.people.agent)))[0].removedAt).not.toBeNull();
    expect((await f.db.select().from(steps).where(eq(steps.id, work.stepId)))[0].assignedUserId).toBeNull();
    expect((await f.db.select().from(steps).where(eq(steps.id, done.id)))[0].assignedUserId).toBe(f.people.agent);
    expect((await f.db.select().from(invitations).where(eq(invitations.id, pending.id)))[0].revokedAt).not.toBeNull();
    expect(await acceptInvite(f.people.agent, token)).toEqual({ ok: false, code: "invite_revoked" });
    expect(await withReadContext(f.people.agent, f.search.id, deal.dealId, async () => ({ ok: true }))).toEqual({ ok: false, code: "not_found" });
    const invited = await inviteMember(f.people.buyer, f.search.id, "agent@example.com", "realtor");
    if (!invited.ok || !("invitationId" in invited)) throw new Error("invite");
    const freshToken = mailer.sent.at(-1)!.text.match(/\/invite\/([a-f0-9]{64})/)![1];
    expect(await acceptInvite(f.people.agent, freshToken)).toMatchObject({ ok: true });
    expect((await requireMember(f.people.agent, f.search.id)).ok).toBe(true);
    expect(await withReadContext(f.people.agent, f.search.id, deal.dealId, async () => ({ ok: true }))).toEqual({ ok: false, code: "not_found" });
    expect((await f.db.select().from(steps).where(eq(steps.id, work.stepId)))[0].assignedUserId).toBeNull();
  });

});

// These exercise CORE's real trigger as well as the membership command.

describe("docs/specs/search-management.md", () => {
  beforeEach(resetApp);

  it("?left=1 keeps an owner on / and announces leaving once", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "My own search");
    if (!created.ok) throw new Error(created.code);
    await signIn(buyer.email, mailer);
    expect(await redirectPath(() => HomePage({ searchParams: Promise.resolve({}) }))).toBe(`/s/${created.searchId}`);
    const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({ left: "1" }) }));
    expect(textContent(html)).toContain("You left the search.");
    expect(elements(html, "p").filter(p => p.attrs.role === "status").map(p => p.text)).toEqual(["You left the search."]);
  });
});

describe("docs/specs/search-management.md", () => {
  beforeEach(resetApp);
  it("Search settings offers Leave to non-owners and hides it from the buyer", async () => {
    const { mailer } = await resetApp();
    const f = await commandFixture();
    for (const role of ["buyer", "partner", "family", "agent"] as const) {
      await signIn(`${role}@example.com`, mailer);
      const html = renderToStaticMarkup(await SettingsPage({ params: Promise.resolve({ searchId: f.search.id }) }));
      expect(textContent(html).includes("Leave this search")).toBe(role !== "buyer");
    }
  });
});

describe("docs/specs/search-management.md", () => {
  beforeEach(resetApp);
  it("the Leave action takes its actor from the session, refuses owners, and redirects a leaver to /?left=1", async () => {
    const { leaveSearchAction } = await import("../../app/s/[searchId]/settings/actions");
    const { mailer } = await resetApp();
    const f = await commandFixture();
    expect(await leaveSearchAction(f.search.id)).toEqual({ ok: false, code: "unauthenticated" });
    await signIn("buyer@example.com", mailer);
    expect(await leaveSearchAction(f.search.id)).toEqual({ ok: false, code: "forbidden" });
    await signIn("partner@example.com", mailer);
    expect(await redirectPath(() => leaveSearchAction(f.search.id))).toBe("/?left=1");
    expect(await requireMember(f.people.partner, f.search.id)).toEqual({ ok: false, code: "not_found" });
  });
});
