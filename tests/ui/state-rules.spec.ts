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
    test(`owner can register with the keyboard and sees disabled ingestion at ${viewport.width}px`,async ({page,context}) => {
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
      const item=page.getByRole("listitem").filter({has:page.getByRole("heading",{name:sourceId,exact:true})});
      await expect(item.getByRole("button",{name:"Ingest source",exact:true})).toBeDisabled();
      const axe=await new AxeBuilder({page}).analyze();
      expect(axe.violations.filter((v) => ["serious","critical"].includes(v.impact ?? "")).map((v) => ({id:v.id,nodes:v.nodes.map((n) => n.target)}))).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
      await page.screenshot({path:`/tmp/rlt37-admin-${viewport.width}.png`,fullPage:true});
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
});
