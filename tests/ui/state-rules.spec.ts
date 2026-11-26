import {getDb} from "../../lib/db/client";
import {ruleJobs,ruleSources,ruleUsage} from "../../lib/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect,test } from "@playwright/test";
import { seedHousehold } from "./session";
import { appOrigin } from "./env.mjs";

test.describe("docs/specs/state-rules.md: source administration",() => {
  test.beforeEach(async ({page}) => {
    await page.route("**/*",(route) => ["127.0.0.1","localhost"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  });
  test("denies a non-admin without exposing source evidence",async ({page,context}) => {
    const seed=await seedHousehold();
    await context.addCookies([{...seed.cookies.realtor,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);
    await page.goto("/admin/state-rules");
    await expect(page.getByRole("heading",{name:"Rule sources",exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Register source",exact:true})).toHaveCount(0);
    await expect(page.getByText("View permitted snapshot")).toHaveCount(0);
  });
  for(const viewport of [{width:390,height:844},{width:1280,height:800}]) {
    test(`owner can register with the keyboard and sees disabled ingestion at ${viewport.width}px`,async ({page,context},testInfo) => {
      const seed=await seedHousehold();
      await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);
      await page.setViewportSize(viewport);await page.goto("/admin/state-rules");
      await expect(page.getByRole("heading",{name:"Rule sources",exact:true})).toBeVisible();
      await expect(page.getByText(/Live ingestion is off/)).toBeVisible();
      const sourceId=`keyboard-${viewport.width}-${crypto.randomUUID()}`;
      await page.getByLabel("Source ID",{exact:true}).focus();await page.keyboard.type(sourceId);
      await page.keyboard.press("Tab");await page.keyboard.type("https://public.example.gov/synthetic.pdf");
      await page.keyboard.press("Tab");await page.keyboard.type("Synthetic public agency");
      await page.getByLabel("Permission to store and quote",{exact:true}).fill("Synthetic public test source; no licensed text.");
      await page.getByRole("button",{name:"Register source",exact:true}).focus();await page.keyboard.press("Enter");
      await expect(page.getByText("Source registered.",{exact:true})).toBeVisible();
      const sources=page.getByRole("region",{name:"Registered sources",exact:true});
      const item=sources.getByRole("listitem").filter({has:page.getByRole("heading",{name:sourceId,exact:true})});
      // Registration preserves the source-ID sort; a larger retained catalog
      // can place this new source beyond the first page.
      const firstSource=sources.getByRole("listitem").first().getByRole("heading",{level:3});
      for(let visited=0;visited<20;visited++) {
        await expect(sources).toBeVisible();await expect(firstSource).toBeVisible();
        if(await item.count()>0) break;
        const previousFirst=await firstSource.innerText();
        const next=sources.getByRole("link",{name:"Next page",exact:true});
        await expect(next).toBeVisible();
        const href=await next.getAttribute("href");expect(href).not.toBeNull();
        const target=new URL(href!,page.url());
        expect(Number(target.searchParams.get("sourcePage"))).toBe(Number(new URL(page.url()).searchParams.get("sourcePage")??1)+1);
        await next.focus();await expect(next).toBeFocused();
        await Promise.all([page.waitForURL(target.href,{waitUntil:"domcontentloaded"}),page.keyboard.press("Enter")]);
        await expect(page).toHaveURL(target.href);
        // Streamed rows may commit after the URL/document-ready event. Wait
        // for the new page's actual list before deciding the source is absent.
        await expect(firstSource).toBeVisible();await expect(firstSource).not.toHaveText(previousFirst);
      }
      await expect(item).toBeVisible();
      await item.getByRole("link",{name:"View source",exact:true}).click();
      expect(new URL(page.url()).searchParams.get("sourceId")).toBe(sourceId);
      await expect(page.getByRole("button",{name:"Ingest source",exact:true})).toBeDisabled();
      const axe=await new AxeBuilder({page}).analyze();
      expect(axe.violations.map((v) => ({id:v.id,nodes:v.nodes.map((n) => n.target)}))).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
      await page.screenshot({path:testInfo.outputPath(`admin-${viewport.width}.png`),fullPage:true});
    });
  }
  test("registration validation preserves inputs and focuses the invalid field",async ({page,context}) => {
    const seed=await seedHousehold();await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);
    await page.goto("/admin/state-rules");
    await page.getByLabel("Source ID",{exact:true}).fill("preserved-source");
    await page.getByRole("button",{name:"Register source",exact:true}).click();
    await expect(page.getByText("Check the highlighted field and use the allowed source details.",{exact:true})).toBeVisible();
    await expect(page.getByLabel("Source ID",{exact:true})).toHaveValue("preserved-source");
    await expect(page.getByLabel("Public source URL",{exact:true})).toBeFocused();
  });
  test("owner can settle uncertain dashboard credits while live ingestion is off",async({page,context})=>{
    const seed=await seedHousehold();const sourceId=`000-settle-${crypto.randomUUID()}`;const jobId=crypto.randomUUID();
    await getDb().insert(ruleSources).values({sourceId,canonicalUrl:"https://agency.example.gov/law.pdf",publisher:"Synthetic public agency",rights:"public_government",permissionNotes:"Local synthetic settlement fixture.",allowedHost:"agency.example.gov",allowedPath:"/law.pdf",maxPdfPages:50});
    await getDb().insert(ruleJobs).values({id:jobId,jobType:"ingest",idempotencyKey:crypto.randomUUID(),sourceId,state:"uncertain",attempts:1,errorCode:"provider_unavailable",finishedAt:new Date()});
    await getDb().insert(ruleUsage).values({jobId,provider:"firecrawl",budgetBucket:"monthly",period:new Date().toISOString().slice(0,7),reservedCredits:51});
    await context.addCookies([{...seed.cookies.buyer,url:appOrigin,httpOnly:true,sameSite:"Lax"}]);await page.goto("/admin/state-rules");
    const reservation=page.getByRole("region",{name:"Unsettled ingestion reservations",exact:true}).getByRole("listitem").filter({has:page.getByRole("heading",{name:sourceId,exact:true})});
    await expect(reservation).toBeVisible();
    await expect(reservation.getByText(jobId,{exact:true})).toBeVisible();
    await expect(reservation.getByText("Reserved credits: 51",{exact:true})).toBeVisible();
    const source=page.getByRole("region",{name:"Registered sources",exact:true}).getByRole("listitem").filter({has:page.getByRole("heading",{name:sourceId,exact:true})});
    await expect(source.getByText("Unsettled credit reservation",{exact:true})).toBeVisible();
    await reservation.getByRole("link",{name:"View source",exact:true}).click();
    expect(new URL(page.url()).searchParams.get("sourceId")).toBe(sourceId);
    const job=page.getByRole("region",{name:"Recent ingestion jobs"}).getByRole("listitem").filter({hasText:sourceId});
    await expect(job.getByRole("button",{name:"Settle",exact:true})).toBeVisible();
    await job.getByLabel("Actual dashboard credits",{exact:true}).fill("0");await job.getByRole("button",{name:"Settle",exact:true}).click();
    await expect(job.getByText("Recorded credits: 0",{exact:true})).toBeVisible();await expect(job.getByRole("button",{name:"Settle",exact:true})).toHaveCount(0);
  });

});
