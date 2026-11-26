vi.mock("../../lib/env-runtime",()=>import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, notificationRuntime, searchChanges } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/notifications.md — RLT-56 I2 daily capture retention",()=>{
  beforeEach(async()=>{
    await resetApp();
    vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("VERCEL_PROJECT_ID","prj_capture_retention");
    vi.stubEnv("BETTER_AUTH_URL","https://realti.example");vi.stubEnv("NOTIFY_SEND_ENABLED","false");
    for(const key of ["MAIL_HASH_KEY","MAIL_UNSUBSCRIBE_KEY","AUTH_RESEND_KEY","NOTIFY_POSTAL_ADDRESS"]) vi.stubEnv(key,undefined);
  });
  afterEach(()=>vi.unstubAllEnvs());
  it.each([true,false])("the real capture worker removes expired pages with capture active=%s, sending off and mail health untouched",async active=>{
    const db=getDb();const owner=await insertUser("capture-retention@example.invalid");
    const search=await createSearch(owner.id,"Synthetic local retention");if(!search.ok) throw new Error("fixture search");
    const [home]=await db.insert(homes).values({searchId:search.searchId,source:"other",sourceUrl:"https://listing.example.invalid/retention",canonicalUrl:"https://listing.example.invalid/retention",savedByUserId:owner.id}).returning();
    await db.insert(notificationRuntime).values({id:1,senderOrigin:"https://realti.example",projectId:"prj_capture_retention",captureProtocol:active?1:null,captureGeneration:1,captureStartedAt:new Date(),generation:1});
    await db.insert(searchChanges).values(Array.from({length:251},()=>({searchId:search.searchId,kind:"home.updated",originId:crypto.randomUUID(),homeId:home.id,captureGeneration:1,occurredAt:new Date(Date.now()-60*86_400_000)})));
    const {runNotificationCapture}=await import("../../lib/notifications/capture-worker");
    expect((await runNotificationCapture()).code).toBe(active?"ok":"disabled");
    expect(await db.select({id:searchChanges.id}).from(searchChanges)).toEqual([]);
    expect((await db.select().from(notificationRuntime).where(eq(notificationRuntime.id,1)))[0]).toMatchObject({runStartedAt:null,lastSuccessAt:null,batchOn:null,cursor:null,leaseToken:null});
  });
});
