import {execFileSync} from "node:child_process";
import {localNodeEnv} from "../helpers/local-node-env.mjs";
import AxeBuilder from "@axe-core/playwright";
import { expect,test } from "@playwright/test";
import { eq,sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { ruleJobs,ruleUsage,ruleReviewItems } from "../../lib/db/schema";
import { appOrigin } from "./env.mjs";
import { seedHousehold } from "./session";
import { reviewCopy as c } from "../../lib/copy/state-rules";

async function queueFixture() {
  const id=crypto.randomUUID(),newer=crypto.randomUUID();const ruleId=`PA.owner.review.${id}`;
  await getDb().insert(ruleReviewItems).values([
    {id,ruleId,version:1,cause:"source_health",dedupeKey:id,createdAt:new Date("2026-11-21T00:00:00Z")},
    {id:newer,ruleId,version:1,cause:"source_health",dedupeKey:newer,createdAt:new Date("2026-11-24T00:00:00Z")},
  ]);
  return {id,newer,ruleId};
}
async function checkedRuleFixture():Promise<{ruleId:string;quote:string}> {
  const output=execFileSync(process.execPath,["--conditions=react-server","--import","tsx","tests/ui/create-rule-review-fixture.ts","--apply"],{encoding:"utf8",env:localNodeEnv(process.env)});
  return JSON.parse(output.trim().split("\n").at(-1)!);
}

test.describe("docs/specs/state-rules.md · RLT-38 owner review",()=>{
 test.beforeEach(async({page})=>{await page.addInitScript(()=>{const target=window as typeof window&{__ruleReviewCsp:string[]};target.__ruleReviewCsp=[];document.addEventListener("securitypolicyviolation",event=>target.__ruleReviewCsp.push(event.effectiveDirective));});await page.route("**/*",route=>["127.0.0.1","localhost"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());});
 test.afterEach(async({page})=>{expect(await page.evaluate(()=>(window as typeof window&{__ruleReviewCsp?:string[]}).__ruleReviewCsp ?? [])).toEqual([]);});
 test("non-admin cannot read review items or snapshots",async({page,context})=>{
  const seed=await seedHousehold();const fixture=await queueFixture();
  await context.addCookies([{...seed.cookies.realtor,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);
  const response=await page.goto("/admin/state-rules");
  await expect(page.getByRole("heading",{name:c.title,exact:true})).toHaveCount(0);
  expect(await response!.text()).not.toContain(fixture.ruleId);
  await expect(page.getByText("View permitted snapshot")).toHaveCount(0);
 });
 for(const width of [390,1280])test(`owner filters and dismisses oldest item by keyboard at ${width}px`,async({page,context},info)=>{
  const seed=await seedHousehold();const fixture=await queueFixture();
  await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);await page.setViewportSize({width,height:900});
  await page.goto("/admin/state-rules?state=PA&cause=source_health&status=pending&draft=1");
  await expect(page.getByText(c.aiOff,{exact:true})).toBeVisible();await expect(page.getByRole("button",{name:c.draft,exact:true})).toBeDisabled();
  const oldest=page.locator(`#review-${fixture.id}`);const newer=page.locator(`#review-${fixture.newer}`);
  expect(await oldest.evaluate((element,next)=>!!(element.compareDocumentPosition(document.getElementById(next)!)&Node.DOCUMENT_POSITION_FOLLOWING),`review-${fixture.newer}`)).toBe(true);
  await expect(newer).toBeVisible();await oldest.getByRole("link",{name:"View review item",exact:true}).click();const dismiss=page.locator("form").filter({has:page.getByRole("button",{name:c.dismiss,exact:true})});
  await dismiss.getByRole("button",{name:c.dismiss,exact:true}).focus();await page.keyboard.press("Enter");
  await expect(dismiss.getByRole("status")).toHaveText(c.validation);await expect(dismiss.getByLabel(c.dispositionReason,{exact:true})).toBeFocused();
  await page.keyboard.type("Reviewed the permitted public evidence; no rule change is required.");
  expect((await new AxeBuilder({page}).analyze()).violations.filter(violation=>["serious","critical"].includes(violation.impact ?? ""))).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath(`owner-review-${width}.png`),fullPage:true});
  await dismiss.getByRole("button",{name:c.dismiss,exact:true}).focus();await page.keyboard.press("Enter");
  await expect(dismiss).toHaveCount(0);await expect(oldest).not.toBeVisible();await expect(newer).toBeVisible();
  await page.getByRole("form",{name:c.filters,exact:true}).getByLabel(c.state,{exact:true}).selectOption("PA");
  await page.getByRole("form",{name:c.filters,exact:true}).getByLabel(c.status,{exact:true}).selectOption("dismissed");await page.getByRole("button",{name:c.apply,exact:true}).click();
  await expect(page.locator(`#review-${fixture.id}`)).toContainText("Reviewed the permitted public evidence");
 });
 test("stale disposition retains typed reason and focuses reload feedback",async({page,context})=>{
  const seed=await seedHousehold();const fixture=await queueFixture();await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);await page.goto("/admin/state-rules");
  await page.locator(`#review-${fixture.id}`).getByRole("link",{name:"View review item",exact:true}).click();
  const dismiss=page.locator("form").filter({has:page.getByRole("button",{name:c.dismiss,exact:true})});const field=dismiss.getByLabel(c.dispositionReason,{exact:true});
  await field.fill("Keep this reason after a concurrent update.");await getDb().update(ruleReviewItems).set({revision:2}).where(eq(ruleReviewItems.id,fixture.id));
  await dismiss.getByRole("button",{name:c.dismiss,exact:true}).click();await expect(field).toHaveValue("Keep this reason after a concurrent update.");
  await expect(dismiss.getByRole("status")).toContainText(c.stale);await expect(dismiss.getByRole("status")).toBeFocused();await expect(dismiss.getByRole("link",{name:c.reload,exact:true})).toBeVisible();
 });
 test("owner confirms only the loaded checked version while AI stays off",async({page,context})=>{
  const seed=await seedHousehold();const fixture=await checkedRuleFixture();await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);await page.goto(`/admin/state-rules?ruleId=${encodeURIComponent(fixture.ruleId)}&version=1`);
  const rule=page.getByRole("region",{name:c.manual,exact:true}).getByRole("listitem").filter({has:page.getByRole("heading",{name:`${fixture.ruleId} · Version 1`,exact:true})}).filter({has:page.getByRole("button",{name:c.confirm,exact:true})});
  await expect(rule).toContainText(fixture.quote);const confirm=rule.locator("form").filter({has:page.getByRole("button",{name:c.confirm,exact:true})});
  await expect(confirm.getByRole("button",{name:c.confirm,exact:true})).toBeEnabled();await confirm.getByLabel(c.basis,{exact:true}).fill("Reviewed text, condition, effect and dated public evidence.");
  await confirm.getByRole("button",{name:c.confirm,exact:true}).click();await expect(rule).toContainText("Confirmed");
  await rule.getByText(c.history,{exact:true}).click();await expect(rule).toContainText("Reviewed text, condition, effect and dated public evidence.");await expect(page.getByText(c.aiOff,{exact:true})).toBeVisible();
 });
 test("owner permanently closes PA initial drafting offline without provider work",async({page,context})=>{
  const seed=await seedHousehold();
  await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);
  const providerRequests:string[]=[];
  page.on("request",request=>{const host=new URL(request.url()).hostname;if(host==="ai-gateway.vercel.sh"||host.endsWith("anthropic.com"))providerRequests.push(request.url());});
  const billing=async()=>({jobs:await getDb().select({id:ruleJobs.id}).from(ruleJobs).where(sql`${ruleJobs.jobType} LIKE 'rule_ai_%'`).orderBy(ruleJobs.id),usage:await getDb().select().from(ruleUsage).where(eq(ruleUsage.provider,"rule_ai")).orderBy(ruleUsage.id)});
  const before=await billing();
  await page.goto("/admin/state-rules");
  await expect(page.getByText(c.aiOff,{exact:true})).toBeVisible();
  const close=page.locator("form").filter({has:page.getByRole("button",{name:c.closeInitialFor("PA"),exact:true})});
  await expect(close.getByRole("button",{name:c.closeInitialFor("PA"),exact:true})).toBeEnabled();
  const reason="Reviewed the initial PA rule set; all later new drafting uses the monthly allowance.";
  await close.getByLabel(c.closeInitialReason,{exact:true}).fill(reason);
  await close.getByRole("button",{name:c.closeInitialFor("PA"),exact:true}).click();
  await expect(page.getByText(c.initialClosed("PA"),{exact:true})).toBeVisible();
  await expect(page.locator("form").filter({has:page.getByRole("button",{name:c.closeInitialFor("PA"),exact:true})})).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(c.initialClosed("PA"),{exact:true})).toBeVisible();
  await expect(page.locator("form").filter({has:page.getByRole("button",{name:c.closeInitialFor("PA"),exact:true})})).toHaveCount(0);
  await expect(page.getByText(c.aiOff,{exact:true})).toBeVisible();
  expect((await getDb().select({state:ruleReviewItems.state,reason:ruleReviewItems.dispositionReason}).from(ruleReviewItems).where(eq(ruleReviewItems.dedupeKey,"initial-closed:PA")))).toEqual([{state:"resolved",reason}]);
  expect(await billing()).toEqual(before);expect(providerRequests).toEqual([]);
 });
});
