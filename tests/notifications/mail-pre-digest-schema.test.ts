import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth, requestMagicLink, resetAuthForTests } from "../../lib/auth";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { getMailer, setMailerForTests } from "../../lib/email/mailer";
import { providerFailure } from "../../lib/email/failure";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { cleanupMail, maintainMail } from "../../lib/email/meter";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

const newStorage=/search_changes|notification_digest_items|notification_warning_observations|capture_protocol|capture_generation|digest_footer_ready|digest_access_baseline/i;
describe("docs/specs/notifications.md — RLT-56 I2 core mail before 0024",()=>{
  let client:PGlite;let db:AppDatabase;let mailer:MemoryMailer;let queries:string[];
  beforeEach(async()=>{
    client=await createTestDatabase({before:"0024_natural_mephistopheles.sql"});queries=[];
    db=drizzle(client,{schema,logger:{logQuery(query){queries.push(query);}}}) as unknown as AppDatabase;
    setTestDb(db);mailer=new MemoryMailer();setMailerForTests(mailer);resetAuthForTests();
    vi.stubEnv("VERCEL_ENV",undefined);vi.stubEnv("VERCEL",undefined);vi.stubEnv("AUTH_RESEND_KEY","");
    vi.stubEnv("SIGNUP_ALLOWLIST",undefined);vi.stubEnv("NOTIFY_SEND_ENABLED","false");
  });
  afterEach(async()=>{setTestDb(null);setMailerForTests(null);resetAuthForTests();vi.unstubAllEnvs();await client?.close();});
  it("sends and verifies a real sign-in code using 0023 storage without any RLT-56 query",async()=>{
    expect((await client.query("SELECT to_regclass('public.auth_rate_limits') AS rate,to_regclass('public.search_changes') AS journal")).rows[0]).toMatchObject({rate:"auth_rate_limits",journal:null});
    const email="pre-digest-signin@example.invalid";
    expect(await requestMagicLink({email,origin:"http://localhost:3000"})).toEqual({ok:true,code:"check_email"});
    expect(mailer.sent).toHaveLength(1);
    const otp=mailer.sent[0].text.match(/\b\d{6}\b/)?.[0];expect(otp).toBeDefined();
    const response=await getAuth().handler(new Request("http://localhost:3000/api/auth/sign-in/email-otp",{
      method:"POST",headers:{origin:"http://localhost:3000","content-type":"application/json"},body:JSON.stringify({email,otp}),
    }));
    expect(response.status).toBe(200);expect(await response.json()).toMatchObject({user:{email}});
    expect((await client.query("SELECT outcome FROM mail_attempts")).rows).toEqual([{outcome:"accepted"}]);
    expect((await client.query("SELECT id FROM session")).rows).toHaveLength(1);
    expect(queries.filter(query=>newStorage.test(query))).toEqual([]);
  });
  it("keeps real invitation and offer metering on the same legacy storage contract",async()=>{
    for(const kind of ["invitation","offer"] as const) await getMailer().send({kind,to:`${kind}@example.invalid`,subject:"Local fixture",text:"Local fixture"});
    expect(mailer.sent).toHaveLength(2);
    expect((await client.query("SELECT kind,outcome FROM mail_attempts ORDER BY kind")).rows).toEqual([{kind:"invitation",outcome:"accepted"},{kind:"offer",outcome:"accepted"}]);
    expect(queries.filter(query=>newStorage.test(query))).toEqual([]);
  });
  it("finalizes a provider quota failure and records its pause on pre-0024 runtime columns",async()=>{
    mailer.outcomes.push(providerFailure("monthly_quota_exceeded",429,null));
    await expect(getMailer().send({kind:"offer",to:"quota-offer@example.invalid",subject:"Local fixture",text:"Local fixture"})).rejects.toMatchObject({code:"monthly_quota"});
    expect((await client.query("SELECT outcome FROM mail_attempts")).rows).toEqual([{outcome:"failed"}]);
    expect((await client.query("SELECT pause_reason FROM notification_runtime")).rows).toEqual([{pause_reason:"monthly_quota"}]);
    expect(queries.filter(query=>newStorage.test(query))).toEqual([]);
  });
  it("maintains mail without new tables or capture columns and keeps RLT-56 references out of the module",async()=>{
    await expect(maintainMail(new Date("2026-11-26T12:00Z"))).resolves.toEqual({attempts:0,receipts:0,payloads:0});
    await expect(db.transaction(tx=>cleanupMail(tx,new Date("2026-11-26T12:00Z")))).resolves.toEqual({attempts:0,receipts:0,payloads:0});
    expect(queries.filter(query=>newStorage.test(query))).toEqual([]);
    expect(readFileSync(new URL("../../lib/email/meter.ts",import.meta.url),"utf8")).not.toMatch(/searchChanges|notificationDigestItems|notificationWarningObservations|search_changes|notification_digest_items|notification_warning_observations/);
  });
});
