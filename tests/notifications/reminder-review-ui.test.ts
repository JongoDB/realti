vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../lib/db/schema";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb, type AppDatabase } from "../../lib/db/client";
import { deals, memberships, participants, planEvents, plans, steps } from "../../lib/db/schema";
import { getReminderView, readStepReminderNotice } from "../../lib/notifications/reminder-view";
import { readReminderStep } from "../../lib/notifications/reminders";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

const now=new Date('2026-11-25T12:00:00Z');
const derivation={countsFromOn:null,countsFromKey:null,periodDays:null,dayBasis:null,countingConvention:null};
async function fixture(ownerRole='agent',evidence=true){
  const db=getDb(),buyer=await insertUser('review-buyer@example.com');
  const created=await createSearch(buyer.id,'PRIVATE-SEARCH-CANARY');if(!created.ok)throw Error('fixture');
  const [plan]=await db.select().from(plans).where(eq(plans.searchId,created.searchId));
  const [step]=await db.insert(steps).values({planId:plan.id,ownerRole,title:'Dated work',reason:'Ask your professional',domain:'general',sourceKind:'manual',dueOn:'2026-11-25'}).returning();
  if(evidence)await db.insert(planEvents).values({planId:plan.id,stepId:step.id,actorUserId:buyer.id,actorRole:'buyer',event:'step.date_changed',createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:derivation}});
  const row={id:step.id,ownerRole,assignedUserId:null,dueOn:step.dueOn,readOnlyReason:null,status:'todo'};
  return {db,buyer,plan,step,searchId:created.searchId,row};
}
describe('docs/specs/notifications.md: review Step-notice parity and bounded preference reads',()=>{
  beforeEach(resetApp);afterEach(()=>vi.restoreAllMocks());
  it.each(['buyer','partner','agent','lender','title','attorney','inspector','insurance'])('uses the worker ownership result for an unassigned %s Step in one SQL read',async ownerRole=>{
    const f=await fixture(ownerRole);
    const worker=await f.db.transaction(tx=>readReminderStep(tx,f.buyer.id,f.searchId,f.step.id,now));
    if(!worker)throw Error('worker fixture');expect(worker.hasDateEvidence).toBe(true);
    const query=vi.spyOn(f.db,'execute');
    try{const notice=await readStepReminderNotice(f.buyer.id,f.searchId,f.row,now);expect(notice?.needsOwner).toBe(worker.needsOwner);expect(query).toHaveBeenCalledTimes(1);}finally{query.mockRestore();}
  });
  it('does not show a coordinator gap when an active partner owns partner work',async()=>{
    const f=await fixture('partner');const partner=await insertUser('active-partner@example.com');
    await f.db.insert(memberships).values({searchId:f.searchId,userId:partner.id,role:'partner'});
    expect(await readStepReminderNotice(f.buyer.id,f.searchId,f.row,now)).toMatchObject({needsOwner:false,canEnable:false});
  });
  it.each(['legacy','proposed'] as const)('offers no reminder prompt for a %s date',async kind=>{
    const f=await fixture('agent',false);
    if(kind==='proposed')await f.db.update(steps).set({dueOn:null}).where(eq(steps.id,f.step.id));
    const worker=await f.db.transaction(tx=>readReminderStep(tx,f.buyer.id,f.searchId,f.step.id,now));expect(worker?.hasDateEvidence??false).toBe(false);
    const query=vi.spyOn(f.db,'execute');
    try{expect(await readStepReminderNotice(f.buyer.id,f.searchId,{...f.row,dueOn:kind==='proposed'?null:f.row.dueOn},now)).toBeNull();expect(query.mock.calls.length).toBeLessThanOrEqual(1);}finally{query.mockRestore();}
  });
  it.each(['confirmed','referenced_manual'] as const)('shares worker eligibility for %s date evidence in one bounded notice read',async kind=>{
    const f=await fixture('agent',false);
    const [source]=await f.db.insert(planEvents).values({planId:f.plan.id,stepId:f.step.id,actorUserId:f.buyer.id,actorRole:'buyer',event:kind==='confirmed'?'step.date_confirmed':'step.date_changed',createdAt:new Date('2026-11-23T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:f.step.dueOn,newDerivation:derivation,sourceReferences:{old:{kind:'manual',url:null,documentId:null,ruleKey:null,ruleVersion:null},new:{kind:'manual',url:null,documentId:null,ruleKey:null,ruleVersion:null}}}}).returning();
    if(kind==='referenced_manual')await f.db.insert(planEvents).values({planId:f.plan.id,stepId:f.step.id,actorUserId:f.buyer.id,actorRole:'buyer',event:'step.date_changed',createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',newDate:f.step.dueOn,newDerivation:derivation,manualDateSourceEventId:source.id}});
    const worker=await f.db.transaction(tx=>readReminderStep(tx,f.buyer.id,f.searchId,f.step.id,now));expect(worker?.hasDateEvidence).toBe(true);
    const query=vi.spyOn(f.db,'execute');
    try{expect(await readStepReminderNotice(f.buyer.id,f.searchId,f.row,now)).toMatchObject({needsOwner:worker?.needsOwner});expect(query).toHaveBeenCalledTimes(1);}finally{query.mockRestore();}
  });
  it('40 undated Steps add zero queries to the preference view',async()=>{
    const f=await fixture();const client=(f.db as typeof f.db & {$client:PGlite}).$client;
    const previous=getDb(), query=vi.fn();
    setTestDb(drizzle(client,{schema,logger:{logQuery:query}}) as unknown as AppDatabase);
    try{
      await getReminderView(f.buyer.id,f.searchId,{now});const baseline=query.mock.calls.length;expect(baseline).toBeGreaterThan(0);query.mockClear();
      await f.db.insert(steps).values(Array.from({length:40},()=>({planId:f.plan.id,title:'Undated work',reason:'No date',domain:'general',ownerRole:'buyer',sourceKind:'manual'})));query.mockClear();
      const view=await getReminderView(f.buyer.id,f.searchId,{now});
      expect(view?.steps).toHaveLength(1);expect(query.mock.calls.length).toBe(baseline);
    }finally{setTestDb(previous);}
  });
  it('40 eligible dated Steps reuse the same query batches',async()=>{
    const f=await fixture();const client=(f.db as typeof f.db & {$client:PGlite}).$client;
    const previous=getDb(), query=vi.fn();
    setTestDb(drizzle(client,{schema,logger:{logQuery:query}}) as unknown as AppDatabase);
    try{
      await getReminderView(f.buyer.id,f.searchId,{now});const baseline=query.mock.calls.length;expect(baseline).toBeGreaterThan(0);query.mockClear();
      const added=await f.db.insert(steps).values(Array.from({length:40},()=>({planId:f.plan.id,title:'Dated work',reason:'Ask your professional',domain:'general',ownerRole:'buyer',sourceKind:'manual',dueOn:'2026-11-25'}))).returning();
      await f.db.insert(planEvents).values(added.map(step=>({planId:f.plan.id,stepId:step.id,actorUserId:f.buyer.id,actorRole:'buyer',event:'step.date_changed' as const,createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:derivation}})));query.mockClear();
      const view=await getReminderView(f.buyer.id,f.searchId,{now});
      expect(view?.steps).toHaveLength(41);expect(query.mock.calls.length).toBe(baseline);
    }finally{setTestDb(previous);}
  });
  it.each(['buyer','partner','family','realtor'] as const)('uses Plan reminders for the current %s search member',async role=>{
    const f=await fixture();await f.db.update(memberships).set({role}).where(and(eq(memberships.searchId,f.searchId),eq(memberships.userId,f.buyer.id)));
    expect(await getReminderView(f.buyer.id,f.searchId,{now})).toMatchObject({label:'Plan reminders'});
  });
  it.each(['lender','title','attorney','inspector','insurance'] as const)('uses Deal updates only for the Deal-only %s',async role=>{
    const f=await fixture();const professional=await insertUser(`${role}@example.com`);
    const [deal]=await f.db.insert(deals).values({planId:f.plan.id,status:'under_contract',effectiveOn:'2026-11-01',homeSnapshot:{addressLine:null,city:null,state:null,zip:null},createdByUserId:f.buyer.id}).returning();
    await f.db.insert(participants).values({dealId:deal.id,userId:professional.id,role});
    expect(await getReminderView(professional.id,f.searchId,{now})).toMatchObject({label:'Deal updates',household:false});
  });
});
