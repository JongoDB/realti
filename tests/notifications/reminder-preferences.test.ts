import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { memberships, notificationPreferences, notificationUsers } from "../../lib/db/schema";
import { savePreferences, stopOptionalEmail } from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { setTestRequestHeaders } from "../helpers/request-headers";
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);
async function save(searchId: string, input: unknown) {
  const actions = await import("../../app/notifications/actions");
  return actions.saveReminderPreferencesAction(searchId, input);
}
describe("docs/specs/notifications.md: RLT-55 personal search consent action", () => {
  let actor: {userId:string;email:string}; let searchId: string;
  beforeEach(async () => {
    const {mailer} = await resetApp(); cache.revalidatePath.mockClear();
    actor = await signIn("reminder-owner@example.com", mailer);
    const result = await createSearch(actor.userId, "Private search");
    if (!result.ok) throw new Error("fixture"); searchId = result.searchId;
  });
  it("saves affirmative reminders and copies for the session actor with foundation consent evidence", async () => {
    expect(await save(searchId,{reminders:true,copies:true})).toEqual({ok:true});
    const [pref] = await getDb().select().from(notificationPreferences);
    expect(pref).toMatchObject({userId:actor.userId,searchId,reminders:true,copies:true,digest:false,reminderCopyVersion:1});
    expect(pref.remindersEnabledAt).toBeInstanceOf(Date);
    expect(pref.digestEnabledAt).toBeNull(); expect(pref.digestCopyVersion).toBeNull();
    expect(cache.revalidatePath).toHaveBeenCalledWith("/notifications");
  });
  it("preserves the existing digest and clears copies when reminders turn off", async () => {
    await savePreferences(actor.userId,searchId,{reminders:true,copies:true,digest:true});
    expect(await save(searchId,{reminders:false,copies:true})).toEqual({ok:true});
    expect((await getDb().select().from(notificationPreferences))[0]).toMatchObject({reminders:false,copies:false,digest:true});
  });
  it("preserves the current epoch digest evidence exactly without granting consent through the form", async () => {
    await savePreferences(actor.userId,searchId,{reminders:false,copies:false,digest:true});
    const [before]=await getDb().select().from(notificationPreferences);
    expect(await save(searchId,{reminders:true,copies:false})).toEqual({ok:true});
    const [after]=await getDb().select().from(notificationPreferences);
    expect({digest:after.digest,enabledAt:after.digestEnabledAt,copyVersion:after.digestCopyVersion,epoch:after.accessEpoch})
      .toEqual({digest:before.digest,enabledAt:before.digestEnabledAt,copyVersion:before.digestCopyVersion,epoch:before.accessEpoch});
    expect(after.reminders).toBe(true);
  });
  it("rejects submitted identity, digest controls, nonbooleans and malformed scope without writes", async () => {
    for (const input of [{reminders:true,copies:false,userId:'other'},{reminders:true,copies:false,digest:true},{reminders:'true',copies:false},null]) {
      expect(await save(searchId,input)).toMatchObject({ok:false,code:'validation'});
    }
    expect(await save('invalid',{reminders:true,copies:false})).toMatchObject({ok:false,code:'validation'});
    expect(await getDb().select().from(notificationPreferences)).toEqual([]);
  });
  it("does not renew a stale digest opt-in when only reminders are enabled after rejoining", async () => {
    await savePreferences(actor.userId,searchId,{reminders:true,copies:false,digest:true});
    await getDb().delete(memberships).where(and(eq(memberships.searchId,searchId),eq(memberships.userId,actor.userId)));
    await getDb().insert(memberships).values({searchId,userId:actor.userId,role:'buyer'});
    expect(await save(searchId,{reminders:true,copies:false})).toEqual({ok:true});
    expect((await getDb().select().from(notificationPreferences))[0]).toMatchObject({reminders:true,digest:false,digestEnabledAt:null,digestCopyVersion:null});
  });
  it("requires a session without accepting a forged actor", async () => {
    setTestRequestHeaders(new Headers());
    expect(await save(searchId,{reminders:true,copies:false})).toMatchObject({ok:false,code:'unauthenticated'});
    expect(await getDb().select().from(notificationUsers)).toEqual([]);
  });
  it("reauthorizes current membership and does not subscribe somebody else's search", async () => {
    const other = await insertUser('other@example.com'); const result = await createSearch(other.id,'Hidden');
    if(!result.ok) throw new Error('fixture');
    expect(await save(result.searchId,{reminders:true,copies:false})).toMatchObject({ok:false,code:'not_found'});
    await getDb().update(memberships).set({removedAt:new Date()}).where(and(eq(memberships.searchId,searchId),eq(memberships.userId,actor.userId)));
    expect(await save(searchId,{reminders:true,copies:false})).toMatchObject({ok:false,code:'not_found'});
    expect(await getDb().select().from(notificationPreferences)).toEqual([]);
  });
  it("keeps global stop-all authoritative and restores no consent", async () => {
    await stopOptionalEmail(actor.userId);
    expect(await save(searchId,{reminders:true,copies:false})).toMatchObject({ok:false,code:'forbidden'});
    expect(await getDb().select().from(notificationPreferences)).toEqual([]);
  });
});
