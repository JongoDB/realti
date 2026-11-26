vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailSuppressions, deals, participants, memberships, notificationOpportunities, notificationPreferences, notificationRuntime, notificationUsers, planEvents, plans, steps } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { activeRecipientHash } from "../../lib/email/keys";
import { savePreferences } from "../../lib/notifications/preferences";
import { insertUser, resetApp } from "../helpers/db";
const now = new Date('2026-11-25T12:00:00Z');
const derivation = {countsFromOn:null,countsFromKey:null,periodDays:null,dayBasis:null,countingConvention:null};
async function view(actor:string,searchId:string) {
  return (await import('../../lib/notifications/reminder-view')).getReminderView(actor,searchId,{now});
}
describe('docs/specs/notifications.md: RLT-55 read-only personal reminder view',()=>{
  beforeEach(async()=>{await resetApp();}); afterEach(()=>vi.unstubAllEnvs());
  async function fixture() {
    const db=getDb(); const buyer=await insertUser('view-buyer@example.com');
    const partner=await insertUser('OTHER-MAILBOX-CANARY@example.com');
    const search=await createSearch(buyer.id,'PRIVATE-SEARCH-CANARY'); if(!search.ok)throw new Error('fixture');
    await db.insert(memberships).values({searchId:search.searchId,userId:partner.id,role:'partner'});
    const [plan]=await db.select().from(plans).where(eq(plans.searchId,search.searchId));
    const [step]=await db.insert(steps).values({planId:plan.id,title:'Confirm inspection date',reason:'PRIVATE-REASON-CANARY',ownerRole:'agent',domain:'general',sourceKind:'manual',dueOn:'2026-11-25'}).returning();
    await db.insert(planEvents).values({planId:plan.id,stepId:step.id,actorUserId:buyer.id,actorRole:'buyer',event:'step.date_changed',createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:derivation}});
    return {db,buyer,partner,searchId:search.searchId,plan,step};
  }
  it('defaults reminders and copies off and reads without creating preferences, runtime, Plan events or repairing access',async()=>{
    const f=await fixture(); const before=await f.db.select().from(planEvents);
    const result=await view(f.buyer.id,f.searchId);
    expect(result).toMatchObject({reminders:false,copies:false,stopAll:false,canCopy:true,service:'unavailable',steps:[{id:f.step.id,needsOwner:true,canEnable:true,personal:'off',outcome:'none'}]});
    expect(JSON.stringify(result)).not.toMatch(/OTHER-MAILBOX|PRIVATE-REASON|PRIVATE-SEARCH|recipientHash|assignedUserId|actorUserId/);
    expect(await f.db.select().from(notificationPreferences)).toEqual([]);
    expect(await f.db.select().from(notificationUsers)).toEqual([]);
    expect(await f.db.select().from(notificationRuntime)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual(before);
  });
  it('keeps shared ownership independent of another persons consent and hides their delivery outcome',async()=>{
    const f=await fixture();
    await savePreferences(f.partner.id,f.searchId,{reminders:true,copies:true,digest:false});
    await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId:f.partner.id,stepId:f.step.id,kind:'reminder',dueOn:'2026-11-25',lead:0,expiresAt:new Date('2026-11-26Z'),fingerprint:'a'.repeat(64),state:'accepted'});
    const partner=await view(f.partner.id,f.searchId);
    expect(partner).toMatchObject({steps:[{needsOwner:true,canEnable:false}]});
    const own=await view(f.buyer.id,f.searchId);
    expect(own).toMatchObject({reminders:false,steps:[{needsOwner:true,personal:'off',outcome:'none'}]});
    expect(JSON.stringify(own)).not.toContain(f.partner.id);
  });
  it('shows expired or unknown own opportunity as not sent, never Sent',async()=>{
    const f=await fixture(); await savePreferences(f.buyer.id,f.searchId,{reminders:true,copies:false,digest:false});
    await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId:f.buyer.id,stepId:f.step.id,kind:'reminder',dueOn:'2026-11-25',lead:3,expiresAt:new Date('2026-11-23Z'),fingerprint:'a'.repeat(64),state:'unknown'});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({steps:[{personal:'eligible',outcome:'not_sent'}]});
  });
  it('does not let an older accepted lead mask a later unknown or expired opportunity',async()=>{
    const f=await fixture();
    for(const [lead,state,expiresAt] of [[3,'accepted',new Date('2026-11-23Z')],[0,'unknown',new Date('2026-11-26Z')]] as const){
      await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId:f.buyer.id,stepId:f.step.id,kind:'reminder',dueOn:'2026-11-25',lead,state,expiresAt,fingerprint:'a'.repeat(64)});
    }
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({steps:[{outcome:'not_sent'}]});
    await f.db.update(notificationOpportunities).set({state:'pending',expiresAt:new Date('2026-11-25T10:00Z')}).where(eq(notificationOpportunities.lead,0));
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({steps:[{outcome:'not_sent'}]});
  });
  it('shows only the viewers suppression and never claims that a stopped recipient is eligible',async()=>{
    const f=await fixture();await savePreferences(f.buyer.id,f.searchId,{reminders:true,copies:false,digest:false});
    const hash=activeRecipientHash(f.buyer.email);
    await f.db.insert(mailSuppressions).values({recipientHash:hash.hash,hashKeyVersion:hash.version,reason:'bounced'});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({deliveryStopped:true,steps:[{personal:'delivery_stopped'}]});
    expect(await view(f.partner.id,f.searchId)).toMatchObject({deliveryStopped:false,steps:[{personal:'off'}]});
  });
  it('requires fresh opt-in after membership replacement and never renders a stale subscription as enabled',async()=>{
    const f=await fixture(); await savePreferences(f.partner.id,f.searchId,{reminders:true,copies:true,digest:false});
    await f.db.delete(memberships).where(and(eq(memberships.searchId,f.searchId),eq(memberships.userId,f.partner.id)));
    await f.db.insert(memberships).values({searchId:f.searchId,userId:f.partner.id,role:'partner'});
    expect(await view(f.partner.id,f.searchId)).toMatchObject({reminders:false,copies:false});
    expect((await f.db.select().from(notificationPreferences))[0]).toMatchObject({reminders:true,copies:true});
  });
  it('guards current access and family sees no Step rows or counts',async()=>{
    const f=await fixture(); const stranger=await insertUser('stranger@example.com');
    expect(await view(stranger.id,f.searchId)).toBeNull(); expect(await view(f.buyer.id,'invalid')).toBeNull();
    await f.db.update(memberships).set({role:'family'}).where(eq(memberships.userId,f.partner.id));
    expect(await view(f.partner.id,f.searchId)).toMatchObject({remindersAllowed:false,canCopy:false,steps:[]});
    await f.db.update(memberships).set({removedAt:now}).where(eq(memberships.userId,f.buyer.id));
    expect(await view(f.buyer.id,f.searchId)).toBeNull();
  });
  it('uses shared runtime health on Preview despite hostile local sender settings',async()=>{
    const f=await fixture();
    vi.stubEnv('VERCEL_ENV','preview'); vi.stubEnv('NOTIFY_SEND_ENABLED','false'); vi.stubEnv('BETTER_AUTH_URL','https://hostile-preview.example');
    vi.stubEnv('AUTH_RESEND_KEY','');vi.stubEnv('MAIL_HASH_KEY','');vi.stubEnv('MAIL_UNSUBSCRIBE_KEY','');vi.stubEnv('RESEND_WEBHOOK_SECRET','');
    await f.db.insert(notificationRuntime).values({id:1,senderOrigin:'https://realti.example',projectId:'prj_test',lastSuccessAt:new Date(now.getTime()-3600000)});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'available'});
    await f.db.update(notificationRuntime).set({lastSuccessAt:new Date(now.getTime()-36*3600000)});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'available'});
    await f.db.update(notificationRuntime).set({lastSuccessAt:new Date(now.getTime()-36*3600000-1)});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'delayed'});
    for(const pauseReason of ['configuration','daily_quota','payload_mismatch']) {
      await f.db.update(notificationRuntime).set({pauseReason,pausedUntil:new Date(now.getTime()+3600000)});
      expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'unavailable'});
    }
    await f.db.update(notificationRuntime).set({pauseReason:null,pausedUntil:null,lastSuccessAt:null});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'unavailable'});
  });
  it('shows incomplete runs as delayed after the lease ends and production local gates remain authoritative',async()=>{
    const f=await fixture(); vi.stubEnv('VERCEL_ENV','preview');
    await f.db.insert(notificationRuntime).values({id:1,senderOrigin:'https://realti.example',projectId:'prj_test',lastSuccessAt:new Date(now.getTime()-3600000),runStartedAt:new Date(now.getTime()-1800000)});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'delayed'});
    await f.db.update(notificationRuntime).set({leaseToken:crypto.randomUUID(),leaseExpiresAt:new Date(now.getTime()+1000)});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'available'});
    vi.stubEnv('VERCEL_ENV','production');vi.stubEnv('NOTIFY_SEND_ENABLED','false');
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'unavailable'});
  });
  it('checks the existing sender gates only on production, including transport and key readiness',async()=>{
    const f=await fixture();
    vi.stubEnv('VERCEL_ENV','production');vi.stubEnv('VERCEL_PROJECT_ID','prj_test');vi.stubEnv('BETTER_AUTH_URL','https://realti.example');
    vi.stubEnv('NOTIFY_SEND_ENABLED','true');vi.stubEnv('AUTH_RESEND_KEY','re_synthetic_fixture_only');
    vi.stubEnv('EMAIL_FROM','Realti <sender@example.com>');vi.stubEnv('EMAIL_REPLY_TO','support@example.com');vi.stubEnv('RESEND_WEBHOOK_SECRET','synthetic-webhook-only');
    await f.db.insert(notificationRuntime).values({id:1,senderOrigin:'https://realti.example',projectId:'prj_test',lastSuccessAt:now});
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({service:'available'});
    for(const [key,invalid] of [['AUTH_RESEND_KEY',''],['MAIL_HASH_KEY',''],['MAIL_UNSUBSCRIBE_KEY',''],['RESEND_WEBHOOK_SECRET',''],['EMAIL_REPLY_TO',''],['VERCEL_PROJECT_ID','other'],['BETTER_AUTH_URL','https://wrong.example'],['NOTIFY_SEND_ENABLED','false']]) {
      const old=process.env[key];vi.stubEnv(key,invalid);
      expect(await view(f.buyer.id,f.searchId),key).toMatchObject({service:'unavailable'});
      vi.stubEnv(key,old);
    }
  });
  it('filters completed, legacy and archived work through current CORE and PLAN eligibility',async()=>{
    const f=await fixture();
    await f.db.insert(steps).values({planId:f.plan.id,title:'LEGACY-HIDDEN',reason:'legacy',ownerRole:'buyer',domain:'general',sourceKind:'manual',dueOn:'2026-11-25'});
    await f.db.update(steps).set({status:'done',completedAt:now,completedByUserId:f.buyer.id}).where(eq(steps.id,f.step.id));
    expect(await view(f.buyer.id,f.searchId)).toMatchObject({steps:[]});
  });
});

describe('docs/specs/notifications.md: bounded authorized Step detail notice',()=>{
  beforeEach(async()=>{await resetApp();});afterEach(()=>vi.unstubAllEnvs());
  async function fixture(role:'buyer'|'partner'|'family'|'realtor'='buyer'){
    const db=getDb();const viewer=await insertUser('detail-viewer@example.com');const search=await createSearch(viewer.id,'PRIVATE-SEARCH');if(!search.ok)throw Error('fixture');
    await db.update(memberships).set({role}).where(eq(memberships.userId,viewer.id));
    const [plan]=await db.select().from(plans).where(eq(plans.searchId,search.searchId));
    const [step]=await db.insert(steps).values({planId:plan.id,title:'Private step',reason:'reason',domain:'general',ownerRole:'agent',sourceKind:'manual',dueOn:'2026-11-25'}).returning();
    await db.insert(planEvents).values({planId:plan.id,stepId:step.id,actorUserId:viewer.id,actorRole:'buyer',event:'step.date_changed',createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:derivation}});
    return {db,viewer,searchId:search.searchId,step,row:{id:step.id,ownerRole:step.ownerRole,assignedUserId:null,dueOn:step.dueOn,readOnlyReason:null,status:'todo'}};
  }
  it.each(['buyer','partner','family','realtor'] as const)('one bounded read honors %s scope without exposing another household consent',async role=>{
    const f=await fixture(role);const {readStepReminderNotice}=await import('../../lib/notifications/reminder-view');
    const query=vi.spyOn(f.db,'execute');
    try{
      const result=await readStepReminderNotice(f.viewer.id,f.searchId,f.row,now);
      expect(query).toHaveBeenCalledTimes(1);
      if(role==='buyer'||role==='partner')expect(result).toMatchObject({reminders:false,needsOwner:true,canEnable:role==='buyer',outcome:'none'});
      else expect(result).toBeNull();
      expect(JSON.stringify(result)).not.toMatch(/userId|email|recipientHash|PRIVATE-SEARCH/);
    }finally{query.mockRestore();}
  });
  it.each(['lender','title','attorney','inspector','insurance'] as const)('keeps Deal-only %s outside household detail notices',async role=>{
    const f=await fixture();
    const [plan]=await f.db.select().from(plans).where(eq(plans.searchId,f.searchId));
    const professional=await insertUser(`${role}@example.com`);
    const [deal]=await f.db.insert(deals).values({planId:plan.id,status:'under_contract',effectiveOn:'2026-11-01',createdByUserId:f.viewer.id,homeSnapshot:{addressLine:null,city:null,state:null,zip:null}}).returning();
    await f.db.insert(participants).values({dealId:deal.id,userId:professional.id,role});
    const {readStepReminderNotice}=await import('../../lib/notifications/reminder-view');
    const query=vi.spyOn(f.db,'execute');
    try{expect(await readStepReminderNotice(professional.id,f.searchId,f.row,now)).toBeNull();expect(query).toHaveBeenCalledTimes(1);}finally{query.mockRestore();}
  });
  it('projects raw-query runtime timestamps and expired current lead without masking by an older acceptance',async()=>{
    const f=await fixture();const {readStepReminderNotice}=await import('../../lib/notifications/reminder-view');
    vi.stubEnv('VERCEL_ENV','preview');
    await f.db.insert(notificationRuntime).values({id:1,senderOrigin:'https://realti.example',projectId:'prj_test',lastSuccessAt:now});
    for(const [lead,state,expiresAt] of [[3,'accepted',new Date('2026-11-23Z')],[0,'pending',new Date('2026-11-25T10:00Z')]] as const){
      await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId:f.viewer.id,stepId:f.step.id,kind:'reminder',dueOn:'2026-11-25',lead,state,expiresAt,fingerprint:'a'.repeat(64)});
    }
    expect(await readStepReminderNotice(f.viewer.id,f.searchId,f.row,now)).toMatchObject({service:'available',outcome:'not_sent'});
    await f.db.update(notificationRuntime).set({lastSuccessAt:new Date(now.getTime()-37*3600000)});
    expect(await readStepReminderNotice(f.viewer.id,f.searchId,f.row,now)).toMatchObject({service:'delayed',outcome:'not_sent'});
  });
  it('binds step, search and viewer identities in SQL and rejects a forged cross-search or removed member',async()=>{
    const f=await fixture();const {readStepReminderNotice}=await import('../../lib/notifications/reminder-view');
    expect(await readStepReminderNotice(f.viewer.id,crypto.randomUUID(),f.row,now)).toBeNull();
    expect(await readStepReminderNotice(f.viewer.id,f.searchId,{...f.row,id:crypto.randomUUID()},now)).toBeNull();
    const other=await insertUser('not-a-member@example.com');expect(await readStepReminderNotice(other.id,f.searchId,f.row,now)).toBeNull();
    await f.db.update(memberships).set({removedAt:now}).where(eq(memberships.userId,f.viewer.id));
    expect(await readStepReminderNotice(f.viewer.id,f.searchId,f.row,now)).toBeNull();
  });
  it('reads only own current-date opportunities, retains unknown as not sent and hides partner consent gaps',async()=>{
    const f=await fixture('partner');const {readStepReminderNotice}=await import('../../lib/notifications/reminder-view');
    await savePreferences(f.viewer.id,f.searchId,{reminders:true,copies:false,digest:false});
    const other=await insertUser('other-mailbox@example.com');
    for(const [userId,dueOn,state] of [[other.id,'2026-11-25','accepted'],[f.viewer.id,'2026-12-01','accepted'],[f.viewer.id,'2026-11-25','unknown']]){
      await f.db.insert(notificationOpportunities).values({searchId:f.searchId,userId,stepId:f.step.id,kind:'reminder',dueOn,lead:0,expiresAt:new Date('2026-11-26Z'),fingerprint:'a'.repeat(64),state});
    }
    expect(await readStepReminderNotice(f.viewer.id,f.searchId,f.row,now)).toMatchObject({reminders:true,needsOwner:true,canEnable:false,outcome:'not_sent'});
  });
});
