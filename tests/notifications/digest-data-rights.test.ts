import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { notificationDigestItems, notificationWarningObservations, notificationOpportunities, notificationDeliveries, notificationPreferences, searchChanges, homes } from "../../lib/db/schema";
import { cleanupCaptureBatch } from "../../lib/notifications/capture-retention";
import { eraseNotificationData, exportOwnNotifications, notificationDataRights } from "../../lib/notifications/data-rights";
import { resetApp, insertUser } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";

async function fixture() {
  const f = await datedReminderFixture(1,"digest-retention@example.invalid");
  const [home] = await f.db.insert(homes).values({searchId:f.searchId,source:"other",sourceUrl:"https://listing.example.invalid/fixture",canonicalUrl:"https://listing.example.invalid/fixture",addressLine:"Synthetic fixture",savedByUserId:f.owner.id}).returning();
  const [delivery] = await f.db.insert(notificationDeliveries).values({searchId:f.searchId,userId:f.owner.id,batchOn:"2026-11-23",expiresAt:new Date("2026-11-24T00:00Z")}).returning();
  const [opportunity] = await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId:f.owner.id,kind:"digest",windowStart:new Date("2026-11-16T11:45Z"),windowEnd:new Date("2026-11-23T11:45Z"),reportingFrom:new Date("2026-11-16T11:45Z"),expiresAt:new Date("2026-11-30T11:45Z"),fingerprint:"safe-fixture",envelopeId:delivery.id}).returning();
  const eventId=randomUUID();
  await f.db.insert(searchChanges).values({id:eventId,searchId:f.searchId,kind:"home.added",homeId:home.id,actorUserId:f.owner.id,originId:home.id,captureGeneration:1,occurredAt:new Date("2026-10-01T12:00Z")});
  await f.db.insert(notificationWarningObservations).values({stepId:f.steps[0].id,warningKind:"retired",present:false,evidenceRevision:"a".repeat(64),captureGeneration:1,firstObservedAt:new Date(),observedAt:new Date()});
  await f.db.insert(notificationDigestItems).values({searchId:f.searchId,userId:f.owner.id,source:"search_changes",eventId,opportunityId:opportunity.id,envelopeId:delivery.id,occurredAt:new Date("2026-10-01T12:00Z"),outcome:"unknown",attemptedAt:new Date("2026-11-23T12:00Z")});
  return {...f,home,delivery,eventId};
}

describe("docs/specs/notifications.md — RLT-56 retention and TRUST",()=>{
  beforeEach(async()=>{await resetApp();});
  it("deletes journal pages beyond four complete Monday 11:45 windows, clears expired times, and never resurrects consumed identities",async()=>{
    const f=await fixture();
    const cutoff=new Date("2026-10-26T11:45:00Z");
    await f.db.insert(searchChanges).values([{searchId:f.searchId,kind:"home.updated",homeId:f.home.id,originId:randomUUID(),captureGeneration:1,occurredAt:cutoff},
      {searchId:f.searchId,kind:"home.updated",homeId:f.home.id,originId:randomUUID(),captureGeneration:1,occurredAt:new Date(cutoff.getTime()-1)}]);
    await cleanupCaptureBatch({db:f.db,now:new Date("2026-11-26T12:00Z")});
    expect((await f.db.select().from(searchChanges)).map(r=>r.occurredAt)).toEqual([cutoff]);
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(1);
    expect((await f.db.select().from(notificationDigestItems))[0]).toMatchObject({eventId:f.eventId,outcome:"unknown",occurredAt:null});
    await expect(f.db.insert(notificationDigestItems).values({searchId:f.searchId,userId:f.owner.id,source:"search_changes",eventId:f.eventId,opportunityId:(await f.db.select().from(notificationOpportunities))[0].id,envelopeId:f.delivery.id})).rejects.toThrow();
  });
  it("bounds journal cleanup to 100 and retains the current window before Monday 11:45",async()=>{
    const f=await fixture();
    await f.db.insert(searchChanges).values(Array.from({length:100},()=>({searchId:f.searchId,kind:"home.updated",homeId:f.home.id,originId:randomUUID(),captureGeneration:1,occurredAt:new Date("2026-10-01T12:00Z")})));
    await f.db.insert(searchChanges).values({searchId:f.searchId,kind:"home.updated",homeId:f.home.id,originId:randomUUID(),captureGeneration:1,occurredAt:new Date("2026-10-19T11:45Z")});
    await cleanupCaptureBatch({db:f.db,now:new Date("2026-11-23T11:44Z")});
    expect(await f.db.select().from(searchChanges)).toHaveLength(2);
  });
  it("registers all three tables, exports only the recipient baseline and erases search rows before parents",async()=>{
    const f=await fixture();const other=await insertUser("other-digest@example.invalid");
    const baseline={version:1 as const,captureGeneration:1,observedAt:"2026-11-23T12:00:00.123456Z",membership:null,participants:[],assignments:[]};
    await f.db.update(notificationPreferences).set({digestAccessBaseline:baseline}).where(and(eq(notificationPreferences.searchId,f.searchId),eq(notificationPreferences.userId,f.owner.id)));
    await f.db.insert(notificationPreferences).values({searchId:f.searchId,userId:other.id,digestAccessBaseline:{...baseline,observedAt:"2026-11-24T12:00:00.654321Z"}});
    expect((await exportOwnNotifications(f.owner.id,f.searchId))?.preferences[0]).toMatchObject({digestAccessBaseline:baseline});
    expect(JSON.stringify(await exportOwnNotifications(f.owner.id,f.searchId))).not.toContain("654321");
    expect(notificationDataRights.map(r=>r.table)).toEqual(expect.arrayContaining(["search_changes","notification_warning_observations","notification_digest_items"]));
    await f.db.transaction(tx=>eraseNotificationData(tx,{searchId:f.searchId}));
    expect(await f.db.select().from(searchChanges)).toHaveLength(0);
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(0);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
  });
  it("account cleanup scrubs journal attribution and only that account's selection and baseline",async()=>{
    const f=await fixture();
    await f.db.transaction(tx=>eraseNotificationData(tx,{userId:f.owner.id}));
    expect((await f.db.select().from(searchChanges))[0]).toMatchObject({actorUserId:null});
    expect(await f.db.select().from(notificationWarningObservations)).toHaveLength(1);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(0);
    expect(await f.db.select().from(notificationPreferences)).toHaveLength(0);
  });
});
