vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { deals, memberships, notificationPreferences, notificationOpportunities, participants, planEvents, steps } from "../../lib/db/schema";
import { savePreferences } from "../../lib/notifications/preferences";
import { insertUser, resetApp } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";
const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
describe("docs/specs/notifications.md: authoritative reminder recipients", () => {
  beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(noon); await resetApp(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  async function group(searchId: string, userId: string) {
    const { readReminderGroup } = await import("../../lib/notifications/reminders");
    const db = getDb();
    const rows = await db.select().from(notificationPreferences);
    const pref = rows.find(row => row.searchId === searchId && row.userId === userId);
    return pref ? db.transaction(tx => readReminderGroup(tx, pref.id, new Date())) : null;
  }
  async function member(searchId: string, role: string, email = `${role}@example.com`) {
    const person = await insertUser(email);
    await getDb().insert(memberships).values({ searchId, userId: person.id, role });
    await savePreferences(person.id, searchId, { reminders: role !== "family", digest: false, copies: false });
    return person;
  }
  it("groups all current recorded manual dates for the active buyer without sending or writing Plan state", async () => {
    const f = await datedReminderFixture();
    const before = await f.db.select().from(planEvents);
    expect(await group(f.searchId, f.owner.id)).toMatchObject({ searchId: f.searchId, userId: f.owner.id, opportunities: [{lead:0}, {lead:0}, {lead:0}] });
    expect(await f.db.select().from(planEvents)).toEqual(before);
  });
  it("does not turn a legacy date or a date with no recorded setter into an eligible deadline", async () => {
    const f = await datedReminderFixture(1);
    await f.db.delete(planEvents);
    expect(await group(f.searchId, f.owner.id)).toBeNull();
  });
  it("sends to every active unassigned partner, and only an explicit household copy goes to the buyer", async () => {
    const f = await datedReminderFixture(1);
    const a = await member(f.searchId, "partner", "partner-a@example.com"), b = await member(f.searchId, "partner", "partner-b@example.com");
    await f.db.update(steps).set({ ownerRole: "partner" }).where(eq(steps.id, f.steps[0].id));
    expect(await group(f.searchId, a.id)).not.toBeNull(); expect(await group(f.searchId, b.id)).not.toBeNull();
    expect(await group(f.searchId, f.owner.id)).toBeNull();
    await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: false, copies: true });
    expect((await group(f.searchId, f.owner.id))?.opportunities).toHaveLength(1);
  });
  it("keeps a valid assignee as the sole primary recipient even when that person opts out", async () => {
    const f = await datedReminderFixture(1); const partner = await member(f.searchId, "partner");
    await f.db.update(steps).set({ ownerRole: "partner", assignedUserId: partner.id }).where(eq(steps.id, f.steps[0].id));
    expect(await group(f.searchId, partner.id)).not.toBeNull();
    await savePreferences(partner.id, f.searchId, { reminders: false, digest: false, copies: false });
    expect(await group(f.searchId, partner.id)).toBeNull(); expect(await group(f.searchId, f.owner.id)).toBeNull();
  });
  it.each(["agent", "lender", "title", "attorney", "inspector", "insurance"])("routes unassigned %s work to the opted-in buyer without choosing a professional", async role => {
    const f = await datedReminderFixture(1);
    await member(f.searchId, "realtor"); await member(f.searchId, "family");
    await f.db.update(steps).set({ ownerRole: role }).where(eq(steps.id, f.steps[0].id));
    expect(await group(f.searchId, f.owner.id)).toMatchObject({ opportunities: [{ coordinator: true }] });
  });
  it("drops ineffective assignment and invitation-epoch consent rather than mailing a removed member", async () => {
    const f = await datedReminderFixture(1); const partner = await member(f.searchId, "partner");
    await f.db.update(steps).set({ ownerRole: "partner", assignedUserId: partner.id }).where(eq(steps.id, f.steps[0].id));
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, partner.id));
    expect(await group(f.searchId, partner.id)).toBeNull();
    expect(await group(f.searchId, f.owner.id)).toMatchObject({ opportunities: [{ coordinator: true }] });
  });
  it.each(["lender", "title", "attorney", "inspector", "insurance"])("mails an assigned enrolled %s only within their current Deal scope", async role => {
    const f = await datedReminderFixture(1); const person = await insertUser(`${role}@example.com`);
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: {addressLine:null,city:null,state:null,zip:null}, status:"under_contract", effectiveOn:f.batchOn }).returning();
    await f.db.insert(participants).values({ dealId:deal.id, userId:person.id, role });
    await f.db.update(steps).set({ ownerRole: role, assignedUserId:person.id, dealId:deal.id }).where(eq(steps.id,f.steps[0].id));
    await savePreferences(person.id,f.searchId,{reminders:true,digest:false,copies:false});
    expect(await group(f.searchId,person.id)).toMatchObject({opportunities:[{coordinator:false}]});
    await f.db.update(participants).set({removedAt:new Date()}).where(eq(participants.userId,person.id));
    expect(await group(f.searchId,person.id)).toBeNull();
    expect(await group(f.searchId,f.owner.id)).toMatchObject({opportunities:[{coordinator:true}]});
  });
  it("reauthorizes every queued opportunity after assignment or date changes", async () => {
    const f = await datedReminderFixture(1);
    const selected = await group(f.searchId,f.owner.id);
    expect(selected).not.toBeNull();
    const { evaluateReminder } = await import("../../lib/notifications/reminders");
    const [row] = await f.db.insert(notificationOpportunities).values({ ...selected!.opportunities[0], searchId:f.searchId, userId:f.owner.id }).returning();
    await f.db.update(steps).set({dueOn:"2030-01-01"}).where(eq(steps.id,f.steps[0].id));
    expect(await f.db.transaction(tx=>evaluateReminder(tx,row,new Date()))).toBeNull();
  });
  it("interrupts an oversized group before it can freeze or checkpoint partial work", async () => {
    const f = await datedReminderFixture(3);
    const [pref] = await f.db.select().from(notificationPreferences).where(eq(notificationPreferences.userId,f.owner.id));
    const { readReminderGroup } = await import("../../lib/notifications/reminders");
    let checks=0;
    await expect(f.db.transaction(tx=>readReminderGroup(tx,pref.id,new Date(),()=>checks++<2))).rejects.toThrow("reminder_scan_interrupted");
    expect(await f.db.select().from(notificationOpportunities)).toEqual([]);
  });

});
