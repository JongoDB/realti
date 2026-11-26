import AxeBuilder from "@axe-core/playwright";
import { and, eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { getDb } from "../../lib/db/client";
import { memberships, notificationPreferences, notificationUsers, notificationOpportunities, planEvents, plans, steps } from "../../lib/db/schema";
import { digestCopy, notificationCopy, reminderCopy as copy } from "../../lib/copy/notifications";
import { appOrigin } from "./env.mjs";
import { seedHousehold } from "./session";

// Allocation required: this file is authored for the lead's exclusive browser lane.
test.describe("docs/specs/notifications.md: personal reminder consent and privacy", () => {
  test.beforeEach(async ({page}) => {
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const target = window as typeof window & {reminderCspViolations:string[]}; target.reminderCspViolations=[];
      document.addEventListener("securitypolicyviolation", event => target.reminderCspViolations.push(event.violatedDirective));
    });
  });
  for (const width of [320,1280]) test(`keyboard opt-in, copies, global stop and fresh consent at ${width}px`, async ({page,context},info) => {
    const f=await seedHousehold(); const db=getDb();
    await context.addCookies([{...f.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax",secure:false}]);
    const path=`/notifications?searchId=${f.searchId}`;
    await page.setViewportSize({width,height:900}); await page.goto(`/s/${f.searchId}/settings`);
    await page.getByRole('link',{name:notificationCopy.preferencesTitle,exact:true}).click();
    await expect(page).toHaveURL(new RegExp(`/notifications\\?searchId=${f.searchId}$`));
    const reminders=page.getByRole('checkbox',{name:copy.control,exact:true});
    const copies=page.getByRole('checkbox',{name:copy.copies,exact:true});
    await expect(reminders).not.toBeChecked(); await expect(copies).not.toBeChecked(); await expect(copies).toBeDisabled();
    await expect(page.getByText(notificationCopy.reminderConsent,{exact:true})).toBeVisible();
    await expect(page.getByText(copy.missedBatch,{exact:true})).toBeVisible();
    for (const pref of await db.select().from(notificationPreferences)) expect(pref).toMatchObject({reminders:false,copies:false,digest:false,remindersEnabledAt:null,digestEnabledAt:null,reminderCopyVersion:null,digestCopyVersion:null});
    const before=await db.select().from(planEvents);
    await reminders.focus(); await page.keyboard.press('Space'); await copies.check();
    await page.getByRole('button',{name:digestCopy.save,exact:true}).focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({hasText:digestCopy.saved})).toBeVisible();
    await page.evaluate(() => {
      const target=window as typeof window & {reminderStatusNode:Element;reminderStatusChanges:string[]};
      const region=document.querySelector('main form [role="status"]')!;target.reminderStatusNode=region;target.reminderStatusChanges=[];
      new MutationObserver(()=>target.reminderStatusChanges.push(region.textContent??'')).observe(region,{subtree:true,childList:true,characterData:true});
    });
    await page.getByRole('button',{name:digestCopy.save,exact:true}).click();
    await expect(page.getByRole('status').filter({hasText:digestCopy.saved})).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>{const target=window as typeof window & {reminderStatusChanges:string[]};return target.reminderStatusChanges;})).toEqual(expect.arrayContaining(['',digestCopy.saved]));
    expect(await page.evaluate(()=>{const target=window as typeof window & {reminderStatusNode:Element};return target.reminderStatusNode===document.querySelector('main form [role="status"]');})).toBe(true);
    const [pref]=await db.select().from(notificationPreferences).where(eq(notificationPreferences.searchId,f.searchId));
    expect(pref).toMatchObject({reminders:true,copies:true,digest:false,reminderCopyVersion:1});
    expect(pref.remindersEnabledAt).toBeInstanceOf(Date);
    await reminders.uncheck(); await page.getByRole('button',{name:digestCopy.save,exact:true}).click();
    await expect.poll(async()=>(await db.select().from(notificationPreferences).where(eq(notificationPreferences.id,pref.id)))[0].copies).toBe(false);
    await expect(copies).not.toBeChecked();
    expect(await db.select().from(planEvents)).toEqual(before);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`reminders-${width}.png`),fullPage:true});
    await page.evaluate(()=>{document.body.style.zoom='2';});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.evaluate(()=>{document.body.style.zoom='1';});
    await page.getByRole('button',{name:notificationCopy.stopAll,exact:true}).click();
    await expect(page.getByRole('button',{name:notificationCopy.resume,exact:true})).toBeVisible();
    expect((await db.select().from(notificationPreferences).where(eq(notificationPreferences.id,pref.id)))[0]).toMatchObject({reminders:false,copies:false});
    await page.getByRole('button',{name:notificationCopy.resume,exact:true}).click();
    await page.goto(path); await expect(reminders).not.toBeChecked();
    expect((await db.select().from(notificationUsers))[0].stopAll).toBe(false);
    expect(await page.evaluate(()=>(window as typeof window & {reminderCspViolations:string[]}).reminderCspViolations)).toEqual([]);
  });
  test('a revoked membership keeps attempted input, focuses the error and never claims a save',async({page,context})=>{
    const f=await seedHousehold();await context.addCookies([{...f.cookies.partner,url:appOrigin,httpOnly:true,sameSite:'Lax',secure:false}]);
    await page.goto(`/notifications?searchId=${f.searchId}`);
    await page.getByRole('checkbox',{name:copy.control,exact:true}).check();
    const db=getDb();const [member]=await db.select().from(memberships).where(and(eq(memberships.searchId,f.searchId),eq(memberships.role,'partner')));
    await db.update(memberships).set({removedAt:new Date()}).where(eq(memberships.id,member.id));
    await page.getByRole('button',{name:digestCopy.save,exact:true}).click();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(notificationCopy.unavailable);
    await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
    await expect(page.getByRole('checkbox',{name:copy.control,exact:true})).toBeChecked();
    for (const pref of await db.select().from(notificationPreferences)) expect(pref).toMatchObject({reminders:false,copies:false,digest:false,remindersEnabledAt:null,digestEnabledAt:null,reminderCopyVersion:null,digestCopyVersion:null});
    await page.reload();await expect(page.getByRole('main').getByRole('alert')).toHaveText(copy.inaccessible);
    await expect(page.getByRole('checkbox',{name:copy.control,exact:true})).toHaveCount(0);
  });
  test('household detail keeps unknown current opportunity separate from an earlier provider acceptance',async({page,context})=>{
    const f=await seedHousehold();const db=getDb();
    const [plan]=await db.select().from(plans).where(eq(plans.searchId,f.searchId));
    const [buyer]=await db.select().from(memberships).where(and(eq(memberships.searchId,f.searchId),eq(memberships.role,'buyer')));
    const [step]=await db.insert(steps).values({planId:plan.id,title:'Verify inspection date',reason:'Confirm with your professional',ownerRole:'agent',domain:'general',sourceKind:'manual',dueOn:'2030-01-01'}).returning();
    await db.insert(planEvents).values({planId:plan.id,stepId:step.id,actorUserId:buyer.userId,actorRole:'buyer',event:'step.date_changed',payload:{contextKey:'household',semanticKey:'manual',fields:['dueOn'],newDate:step.dueOn,newDerivation:{countsFromOn:null,countsFromKey:null,periodDays:null,dayBasis:null,countingConvention:null}}});
    for(const [lead,state] of [[3,'accepted'],[0,'unknown']] as const){
      await db.insert(notificationOpportunities).values({searchId:f.searchId,userId:buyer.userId,stepId:step.id,kind:'reminder',dueOn:'2030-01-01',lead,state,expiresAt:new Date('2030-01-02Z'),fingerprint:'a'.repeat(64)});
    }
    const before=await db.select().from(planEvents);
    await context.addCookies([{...f.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:'Lax',secure:false}]);
    await page.goto(`/s/${f.searchId}/plan/steps/${step.id}`);
    const notice=page.getByRole('region',{name:copy.title,exact:true});
    await expect(notice.getByText(copy.needsOwner,{exact:true})).toBeVisible();
    await expect(notice.getByText(copy.canEnable,{exact:true})).toBeVisible();
    await expect(notice.getByText(copy.notSent,{exact:true})).toBeVisible();
    await expect(notice.getByText(copy.accepted,{exact:true})).toHaveCount(0);
    expect(await db.select().from(planEvents)).toEqual(before);
    await context.clearCookies();await context.addCookies([{...f.cookies.partner,url:appOrigin,httpOnly:true,sameSite:'Lax',secure:false}]);
    await page.reload();await expect(notice.getByText(copy.needsOwner,{exact:true})).toBeVisible();
    await expect(notice.getByText(copy.canEnable,{exact:true})).toHaveCount(0);
    await expect(notice.getByText(copy.notSent,{exact:true})).toHaveCount(0);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    expect(await page.evaluate(()=>(window as typeof window & {reminderCspViolations:string[]}).reminderCspViolations)).toEqual([]);
  });

});
