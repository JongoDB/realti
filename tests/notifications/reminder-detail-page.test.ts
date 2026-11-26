import { eq } from 'drizzle-orm';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlanStepPage from '../../app/s/[searchId]/plan/steps/[stepId]/page';
import { getDb } from '../../lib/db/client';
import { memberships, planEvents, plans, steps } from '../../lib/db/schema';
import { createSearch } from '../../lib/searches/create-search';
import { insertUser, resetApp } from '../helpers/db';
import { links } from '../helpers/html';
const auth=vi.hoisted(()=>({getRenderSession:vi.fn()}));
vi.mock('../../lib/request-reads',async original=>({...await original<typeof import('../../lib/request-reads')>(),getRenderSession:auth.getRenderSession}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
async function page(searchId:string,stepId:string){return PlanStepPage({params:Promise.resolve({searchId,stepId}),searchParams:Promise.resolve({})});}
describe('docs/specs/notifications.md: household Step detail reminder notice',()=>{
  beforeEach(async()=>{await resetApp();});afterEach(()=>vi.restoreAllMocks());
  async function fixture(){
    const db=getDb();const viewer=await insertUser('detail-owner@example.com');const created=await createSearch(viewer.id,'Secret search');if(!created.ok)throw Error('fixture');
    const [plan]=await db.select().from(plans).where(eq(plans.searchId,created.searchId));
    const [step]=await db.insert(steps).values({planId:plan.id,title:'Verify inspection date',reason:'Check your professional',domain:'general',ownerRole:'agent',sourceKind:'manual',dueOn:'2026-12-01'}).returning();
    await db.insert(planEvents).values({planId:plan.id,stepId:step.id,actorUserId:viewer.id,actorRole:'buyer',event:'step.date_changed',createdAt:new Date('2026-11-24T12:00Z'),payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:{countsFromOn:null,countsFromKey:null,periodDays:null,dayBasis:null,countingConvention:null}}});
    auth.getRenderSession.mockResolvedValue({user:{id:viewer.id}});return {db,viewer,searchId:created.searchId,step};
  }
  it('adds own off and shared assignment notice to the real detail page while retaining Step authority',async()=>{
    const f=await fixture();const before=await f.db.select().from(planEvents);
    const html=renderToStaticMarkup(await page(f.searchId,f.step.id));
    expect(html).toContain('Verify inspection date');expect(html).toContain('Check your professional');
    expect(html).toContain('Email reminders are off. Check your Plan for dates.');
    expect(html).toContain('This step needs an owner · Buyer coordinates follow-up');
    expect(html).toContain('You can enable reminders for this step');
    expect(links(html)).toContainEqual({name:'Email preferences',href:`/notifications?searchId=${f.searchId}`});
    expect(await f.db.select().from(planEvents)).toEqual(before);
  });
  it('keeps the buyer consent gap out of a partner detail and denies forged Step scope',async()=>{
    const f=await fixture();await f.db.update(memberships).set({role:'partner'}).where(eq(memberships.userId,f.viewer.id));
    const html=renderToStaticMarkup(await page(f.searchId,f.step.id));
    expect(html).toContain('This step needs an owner · Buyer coordinates follow-up');
    expect(html).not.toContain('You can enable reminders for this step');
    await expect(page(crypto.randomUUID(),f.step.id)).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(page(f.searchId,crypto.randomUUID())).rejects.toThrow('NEXT_NOT_FOUND');
  });
  it('does not render household delivery notices for a professional even if a future detail adapter authorizes their row',async()=>{
    const f=await fixture();const screen=await import('../../lib/plans/screen');
    const detail=await screen.readPlanStepDetail(f.viewer.id,f.searchId,f.step.id);if(!detail.ok)throw Error('fixture');
    await f.db.update(memberships).set({role:'realtor'}).where(eq(memberships.userId,f.viewer.id));
    vi.spyOn(screen,'readPlanStepDetail').mockResolvedValue(detail);
    const html=renderToStaticMarkup(await page(f.searchId,f.step.id));
    expect(html).not.toContain('Email reminders are off.');expect(html).not.toContain('Buyer coordinates follow-up');
    expect(links(html)).not.toContainEqual({name:'Email preferences',href:`/notifications?searchId=${f.searchId}`});
  });
});
