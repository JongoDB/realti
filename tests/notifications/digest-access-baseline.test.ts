import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { resetApp, insertUser } from "../helpers/db";
import { deals, invitations, memberships, notificationPreferences, participants, steps } from "../../lib/db/schema";
import { datedReminderFixture } from "./reminder-fixtures";

describe("docs/specs/notifications.md: continuous per-scope digest access", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T12:00:00Z"));
    await resetApp();
  });
  afterEach(() => { vi.useRealTimers(); });
  async function fixture() {
    const f = await datedReminderFixture(1);
    await f.db.execute(sql`insert into notification_runtime(id,capture_protocol,capture_generation,capture_started_at)
      values(1,1,1,clock_timestamp()-interval '1 day')`);
    return f;
  }
  it("reconciles precise grant references without changing consent, revisions, Plan events or mail", async () => {
    const f = await fixture();
    await f.db.execute(sql`update memberships set created_at='2026-11-25T12:00:00.123456Z' where user_id=${f.owner.id}`);
    const before = (await f.db.select().from(notificationPreferences))[0];
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    const value = await reconcileDigestAccess(f.owner.id, f.searchId);
    expect(value?.membership?.grantedAt).toBe("2026-11-25T12:00:00.123456Z");
    const after = (await f.db.select().from(notificationPreferences))[0];
    expect({ ...after, digestAccessBaseline: null }).toEqual({ ...before, digestAccessBaseline: null });
    expect(after.digestAccessBaseline).toEqual(value);
    for (const table of ["notification_opportunities", "notification_deliveries", "mail_attempts"])
      expect((await f.db.execute(sql.raw(`select count(*)::int as n from ${table}`))).rows).toEqual([{ n: 0 }]);
  });
  it("creates only an off tracking row and denies forged and removed scopes", async () => {
    const f = await fixture(); const other = await insertUser("outside@example.invalid");
    await f.db.delete(notificationPreferences);
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    expect(await reconcileDigestAccess(other.id, f.searchId)).toBeNull();
    expect(await reconcileDigestAccess(f.owner.id, crypto.randomUUID())).toBeNull();
    expect(await reconcileDigestAccess(f.owner.id, f.searchId)).not.toBeNull();
    expect((await f.db.select().from(notificationPreferences))[0]).toMatchObject({ digest: false, reminders: false, copies: false, digestEnabledAt: null, remindersEnabledAt: null });
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.owner.id));
    expect(await reconcileDigestAccess(f.owner.id, f.searchId)).toBeNull();
    expect((await f.db.select().from(notificationPreferences))[0].digestAccessBaseline).toMatchObject({ membership: null, participants: [], assignments: [] });
  });
  it("starts a new interval after an invite-epoch change even when the membership row is reused", async () => {
    const f = await fixture();
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    const first = await reconcileDigestAccess(f.owner.id, f.searchId);
    const acceptedAt = "2026-11-26T13:00:00.654321Z";
    await f.db.insert(invitations).values({ searchId: f.searchId, email: f.owner.email, role: "partner", tokenHash: "new-invite", invitedByUserId: f.owner.id, expiresAt: new Date("2027-01-01"), acceptedAt: new Date(acceptedAt) });
    await f.db.execute(sql`update invitations set accepted_at=${acceptedAt}::timestamptz where token_hash='new-invite'`);
    vi.setSystemTime(new Date("2026-11-26T14:00:00Z"));
    const next = await reconcileDigestAccess(f.owner.id, f.searchId);
    expect(next?.membership?.inviteEpoch).not.toBe(first?.membership?.inviteEpoch);
    expect(next?.membership?.continuousFrom).toBe(acceptedAt);
  });
  it("retains independent participant intervals and observes missing assignment history only once", async () => {
    const f = await fixture(); const person = await insertUser("title@example.invalid");
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: f.batchOn }).returning();
    const [p] = await f.db.insert(participants).values({ dealId: deal.id, userId: person.id, role: "title" }).returning();
    await f.db.update(steps).set({ dealId: deal.id, ownerRole: "title", assignedUserId: person.id }).where(eq(steps.id, f.steps[0].id));
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    const first = await reconcileDigestAccess(person.id, f.searchId);
    expect(first?.participants).toMatchObject([{ participantId: p.id, dealId: deal.id }]);
    expect(first?.assignments).toMatchObject([{ stepId: f.steps[0].id, participantId: p.id, basis: "observed", sourceEventId: null }]);
    const next = await reconcileDigestAccess(person.id, f.searchId);
    expect(next?.assignments).toEqual(first?.assignments);
    await f.db.update(participants).set({ removedAt: new Date() }).where(eq(participants.id, p.id));
    expect(await reconcileDigestAccess(person.id, f.searchId)).toBeNull();
  });
  it("discards an old-generation baseline without reviving history", async () => {
    const f = await fixture();
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    await reconcileDigestAccess(f.owner.id, f.searchId);
    await f.db.execute(sql`update notification_runtime set capture_generation=2,capture_started_at=clock_timestamp()`);
    expect(await reconcileDigestAccess(f.owner.id, f.searchId)).toMatchObject({ captureGeneration: 2 });
    await f.db.execute(sql`update notification_runtime set capture_protocol=null`);
    expect(await reconcileDigestAccess(f.owner.id, f.searchId)).toBeNull();
  });
  it("honors the capture budget before any access query or tracking write", async () => {
    const f = await fixture();
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    await expect(reconcileDigestAccess(f.owner.id, f.searchId, { continueScan: () => false })).rejects.toThrow("digest_access_interrupted");
    expect((await f.db.select().from(notificationPreferences))[0].digestAccessBaseline).toBeNull();
  });
  it("does not truncate assignment candidates before CORE filters work that needs personal assignment", async () => {
    const f = await fixture(); const person = await insertUser("bounded-lender@example.invalid");
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: f.batchOn }).returning();
    await f.db.insert(participants).values({ dealId: deal.id, userId: person.id, role: "lender" });
    await f.db.insert(steps).values(Array.from({ length: 2001 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      planId: f.plan.id, dealId: deal.id, title: "Financing task", reason: "Public fixture", domain: "financing", ownerRole: "lender", sourceKind: "manual", assignedUserId: person.id })));
    const last = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await f.db.insert(steps).values({ id: last, planId: f.plan.id, dealId: deal.id, title: "General task", reason: "Public fixture", domain: "general", ownerRole: "lender", sourceKind: "manual", assignedUserId: person.id });
    const { reconcileDigestAccess } = await import("../../lib/notifications/digest-access");
    expect((await reconcileDigestAccess(person.id, f.searchId))?.assignments.map(a => a.stepId)).toEqual([last]);
  });
});
