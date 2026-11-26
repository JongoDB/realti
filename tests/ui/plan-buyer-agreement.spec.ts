import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { appOrigin } from "./env.mjs";
import { planSnapshot } from "./seed-plan";
import { agreementSnapshot, fenceAgreementSearch, removeAgreementAgent, removeAgreementPartner, seedPlanBuyerAgreement, storedAgreement, type AgreementFixture } from "./seed-plan-buyer-agreement";
import type { SessionCookie } from "./session";

const agreementTitle = "Review the buyer agreement and agent pay";
const noAgent = "Ask an agent about services and pay; ask an attorney about terms you do not understand.";
const stateGap = "State buyer-agreement rule: Not on file · Ask your agent or attorney";
const signedGap = "Signed copy: Not on file · Ask your agent for a copy";
const questions = "What services and homes does this cover? How long does it last? Is it exclusive? What is the pay and when is it due? Who pays if the seller contributes nothing? How can we change or end it?";
const copyError = "Could not copy the questions. Select the text and copy it.";
const narUrl = "https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements";
const explanation = [
  "A buyer agreement describes the agent's services and pay. Services, duration and compensation are negotiable; compensation is not set by law. Pay must be clearly defined: $0, a flat fee, a percentage or an hourly rate, never open-ended or a range.",
  "NAR's requirement for many real estate professionals took effect August 17, 2024. It calls for an agreement before an agent-led in-person or virtual tour, with exceptions for an independent open-house visit or discussing services. State rules can differ.",
  "Your agreement describes your payment responsibility. You can request and negotiate seller or seller-agent payment. Ask how any contribution affects what you owe and when pay is due.",
];

async function signIn(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}
async function localOnly(page: Page) {
  await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
}
async function showAgreement(page: Page, f: AgreementFixture, role: "buyer" | "partner" | "realtor", preview = role === "realtor") {
  if (preview) {
    await page.goto(`/s/${f.searchId}/plan${role === "realtor" ? "" : `?homeId=${f.other.id}`}`);
    await expect(page.getByRole("heading", { level: 1, name: "Your Plan", exact: true })).toBeVisible();
    await page.getByRole("main").locator("summary").filter({ hasText: agreementTitle }).first().click();
  } else {
    await page.goto(`/s/${f.searchId}/plan/steps/${f.agreement.id}`);
    await expect(page.getByRole("heading", { level: 1, name: agreementTitle, exact: true })).toBeVisible();
  }
}
function observePosts(page: Page) {
  const requests: string[] = [];
  page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
  return requests;
}

test.describe("docs/specs/plan.md · Buyer agreement (RLT-47)", () => {
  test("no-agent review never implies signature", async ({ page, context }) => {
    const f = await seedPlanBuyerAgreement({ withAgent: false });
    const initial = await planSnapshot(f.searchId);
    const origin = initial.origins.find(row => row.originKind === "national" && row.semanticKey === "buyer_agreement");
    if (!origin) throw new Error("buyer_agreement_fixture_missing");
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    await context.addCookies([{ ...f.cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/s/${f.searchId}/plan/steps/${origin.stepId}`);
    await expect(page.getByRole("heading", { name: "Review the buyer agreement and agent pay", exact: true })).toBeVisible();
    await expect(page.getByText("Ask an agent about services and pay; ask an attorney about terms you do not understand.", { exact: true })).toBeVisible();
    const signedCopy = page.getByText("Signed copy: Not on file · Ask your agent for a copy", { exact: true });
    await expect(signedCopy).toBeVisible();
    expect(await planSnapshot(f.searchId)).toEqual(initial);

    await page.getByRole("button", { name: "Mark done", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Mark step done" });
    await dialog.getByLabel("What was completed? (optional)", { exact: true }).fill("Discussed services and pay.");
    await dialog.getByRole("button", { name: "Mark done", exact: true }).click();
    await expect(page.getByText("Status: Done", { exact: true })).toBeVisible();
    await expect(signedCopy).toBeVisible();
    await expect(page.getByText("Discussed services and pay.", { exact: true })).toBeVisible();
    await expect(page.getByText(/^(Signed|Enforceable|Paid|Signed copy on file)$/)).toHaveCount(0);
    const saved = await planSnapshot(f.searchId);
    expect(saved.steps.find(row => row.id === origin.stepId)?.status).toBe("done");
    const completed = saved.events.filter(row => row.stepId === origin.stepId && row.event === "step.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0].actorUserId).toBe(f.buyer);
    expect(completed[0].payload).toMatchObject({ status: "done", note: "Discussed services and pay." });
    expect(JSON.stringify(completed[0].payload)).not.toMatch(/signature|enforceable|paid/i);
  });

  for (const role of ["buyer", "partner", "realtor"] as const) {
    test(`${role} sees the national explanation, citation and honest state and signed-copy gaps`, async ({ page, context }, info) => {
      const f = await seedPlanBuyerAgreement({ withAgent: true });
      await localOnly(page);
      await signIn(context, f.cookies[role]);
      const before = await agreementSnapshot(f);
      await showAgreement(page, f, role);
      const main = page.getByRole("main");
      for (const paragraph of explanation) await expect(main.getByText(paragraph, { exact: true })).toBeVisible();
      await expect(main.locator(`a[href="${narUrl}"]`).first()).toBeVisible();
      await expect(main.locator('time[datetime="2026-11-12"]').first()).toBeVisible();
      await expect(main.getByText(stateGap, { exact: true })).toBeVisible();
      await expect(main.getByText(signedGap, { exact: true })).toBeVisible();
      await expect(main.getByText(noAgent, { exact: true })).toHaveCount(0);
      const ask = main.getByRole("button", { name: "Ask your agent", exact: true });
      if (role === "realtor") await expect(ask).toHaveCount(0);
      else await expect(ask).toBeVisible();
      await expect(main.locator('input[type="file"]')).toHaveCount(0);
      if (role === "realtor") {
        await expect(main.locator('a[href*="/plan/steps/"]')).toHaveCount(0);
        await expect(main.getByRole("button", { name: "Mark done", exact: true })).toHaveCount(0);
        await expect(main.getByRole("region", { name: "Step history" })).toHaveCount(0);
        const html = await page.content();
        for (const step of before.steps) expect(html).not.toContain(step.id);
      }
      await page.screenshot({ path: info.outputPath(`agreement-role-${role}.png`), fullPage: true });
      expect(await agreementSnapshot(f)).toEqual(before);
    });
  }

  for (const scenario of ["partner without an agent", "buyer after the agent is removed"] as const) {
    test(`${scenario} sees the no-agent guidance and local questions`, async ({ page, context }, info) => {
      const removedAgent = scenario === "buyer after the agent is removed";
      const f = await seedPlanBuyerAgreement({ withAgent: removedAgent });
      if (removedAgent) await removeAgreementAgent(f);
      const role = removedAgent ? "buyer" : "partner";
      await localOnly(page);
      await signIn(context, f.cookies[role]);
      const before = await agreementSnapshot(f);
      for (const preview of [false, true]) {
        await showAgreement(page, f, role, preview);
        await expect(page.getByText(noAgent, { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`agreement-no-agent-${role}-${preview ? "preview" : "detail"}.png`), fullPage: true });
        const ask = page.getByRole("button", { name: "Ask your agent", exact: true });
        await ask.click();
        const dialog = page.getByRole("dialog", { name: "Ask your agent", exact: true });
        await expect(dialog.getByText(questions, { exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(ask).toBeFocused();
      }
      expect(await agreementSnapshot(f)).toEqual(before);
    });
  }

  test("Ask your agent copies exactly the six questions locally and restores focus without sending anything", async ({ page, context }) => {
    const f = await seedPlanBuyerAgreement();
    await localOnly(page);
    await signIn(context, f.cookies.buyer);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin });
    await showAgreement(page, f, "buyer");
    const before = await agreementSnapshot(f), posts = observePosts(page);
    const trigger = page.getByRole("button", { name: "Ask your agent", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Ask your agent", exact: true });
    const copy = dialog.getByRole("button", { name: "Copy questions", exact: true });
    await expect(copy).toBeFocused();
    await expect(dialog.getByText(questions, { exact: true })).toBeVisible();
    await copy.click();
    await expect(dialog.getByRole("status")).toHaveText("Questions copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(questions);
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(copy).toBeFocused();
    await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(trigger).toBeFocused();
    expect(posts).toEqual([]);
    expect(await agreementSnapshot(f)).toEqual(before);
  });

  test("a failed clipboard write shows the fixed error and keeps the questions available for a real retry", async ({ page, context }) => {
    const f = await seedPlanBuyerAgreement();
    await localOnly(page);
    await signIn(context, f.cookies.buyer);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin });
    await page.addInitScript(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      let fail = true;
      navigator.clipboard.writeText = async value => {
        if (fail) { fail = false; throw new DOMException("Synthetic clipboard denial", "NotAllowedError"); }
        return write(value);
      };
    });
    await showAgreement(page, f, "buyer");
    const before = await agreementSnapshot(f), posts = observePosts(page);
    await page.getByRole("button", { name: "Ask your agent", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Ask your agent", exact: true });
    const copy = dialog.getByRole("button", { name: "Copy questions", exact: true });
    await copy.click();
    await expect(dialog.getByRole("alert")).toHaveText(copyError);
    await expect(dialog.getByRole("alert")).toBeFocused();
    const paragraph = dialog.getByText(questions, { exact: true });
    await expect(paragraph).toBeVisible();
    expect(await paragraph.evaluate(element => getComputedStyle(element).userSelect)).not.toBe("none");
    await expect(copy).toBeEnabled();
    await copy.click();
    await expect(dialog.getByRole("status")).toHaveText("Questions copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(questions);
    expect(posts).toEqual([]);
    expect(await agreementSnapshot(f)).toEqual(before);
  });

  test("partner discussion completion retains actual history without giving the agent a signature or completion claim", async ({ page, context }) => {
    const f = await seedPlanBuyerAgreement();
    await localOnly(page);
    await signIn(context, f.cookies.partner);
    await showAgreement(page, f, "partner");
    await page.getByRole("button", { name: "Mark done", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Mark step done", exact: true });
    await dialog.getByLabel("What was completed? (optional)", { exact: true }).fill("Talked through services and compensation. HOUSEHOLD_AGREEMENT_NOTE");
    await dialog.getByRole("button", { name: "Mark done", exact: true }).click();
    await expect(page.getByText("Status: Done", { exact: true })).toBeVisible();
    await signIn(context, f.cookies.buyer);
    await showAgreement(page, f, "buyer");
    const history = page.getByRole("region", { name: "Step history", exact: true });
    await expect(history.getByText("Talked through services and compensation. HOUSEHOLD_AGREEMENT_NOTE", { exact: true })).toBeVisible();
    await expect(page.getByText(/Marked done by Pat for Buyer/).first()).toBeVisible();
    await expect(page.getByText(signedGap, { exact: true })).toBeVisible();
    await expect(page.getByText(/^(Signed|Enforceable|Paid|Signed copy on file)$/)).toHaveCount(0);
    const saved = await agreementSnapshot(f), step = await storedAgreement(f);
    expect(step.status).toBe("done");
    expect(step.completedByUserId).toBe(f.users.partner);
    expect(saved.documents).toEqual([]);
    expect(saved.attachments).toEqual([]);
    const events = saved.events.filter(event => event.stepId === f.agreement.id && event.event === "step.completed");
    expect(events).toHaveLength(1);
    expect(events[0].actorRole).toBe("partner");
    expect(JSON.stringify(events[0].payload)).not.toMatch(/signature|enforceable|paid/i);
    await signIn(context, f.cookies.realtor);
    await showAgreement(page, f, "realtor");
    await expect(page.getByText("Status: Done", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Step history" })).toHaveCount(0);
    expect(await page.content()).not.toContain("HOUSEHOLD_AGREEMENT_NOTE");
    expect(await agreementSnapshot(f)).toEqual(saved);
  });

  test("family, outsiders, removed members and existing fences get no agreement payload with deletion flags off", async ({ page, context }) => {
    test.skip(process.env.TRUST_DELETION_ENABLED === "true" || process.env.TRUST_CLEANUP_ENABLED === "true", "This case exercises existing fences with deletion flags disabled.");
    const f = await seedPlanBuyerAgreement();
    await localOnly(page);
    await removeAgreementPartner(f);
    const before = await agreementSnapshot(f);
    for (const role of ["family", "outsider", "partner"] as const) {
      await signIn(context, f.cookies[role]);
      for (const path of [`/s/${f.searchId}/plan`, `/s/${f.searchId}/plan/steps/${f.agreement.id}`]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: "Page not found", exact: true })).toBeVisible();
        const main = page.getByRole("main");
        await expect(main.getByText(explanation[0], { exact: true })).toHaveCount(0);
        await expect(main.getByRole("button", { name: "Ask your agent", exact: true })).toHaveCount(0);
        await expect(main.getByText(/^(Completed|Earlier work) \(\d+\)$/)).toHaveCount(0);
      }
    }
    expect(await agreementSnapshot(f)).toEqual(before);
    await fenceAgreementSearch(f);
    await signIn(context, f.cookies.buyer);
    const fenced = await agreementSnapshot(f);
    await page.goto(`/s/${f.searchId}/plan/steps/${f.agreement.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Plan test search", exact: true })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText(/^The buyer scheduled this search for deletion on /);
    await expect(page.getByText(explanation[0], { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ask your agent", exact: true })).toHaveCount(0);
    expect(await agreementSnapshot(f)).toEqual(fenced);
  });

  for (const width of [390, 1280]) {
    test(`agreement details, preview and questions dialog pass axe at ${width}px with keyboard and zoom`, async ({ page, context }, info) => {
      const f = await seedPlanBuyerAgreement();
      await localOnly(page);
      await signIn(context, f.cookies.buyer);
      const before = await agreementSnapshot(f);
      for (const preview of [false, true]) {
        await page.setViewportSize({ width, height: 900 });
        await showAgreement(page, f, "buyer", preview);
        await expect(page.getByText(noAgent, { exact: true })).toHaveCount(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await page.screenshot({ path: info.outputPath(`agreement-${preview ? "preview" : "detail"}-${width}.png`), fullPage: true });
        const sizes = width === 390 ? [[390, "1"], [320, "1"], [640, "2"]] as const : [[1280, "1"]] as const;
        for (const [viewportWidth, zoom] of sizes) {
          await page.setViewportSize({ width: viewportWidth, height: 900 });
          await page.evaluate(value => { document.documentElement.style.zoom = value; }, zoom);
          const trigger = page.getByRole("button", { name: "Ask your agent", exact: true });
          await trigger.click();
          const dialog = page.getByRole("dialog", { name: "Ask your agent", exact: true });
          const copy = dialog.getByRole("button", { name: "Copy questions", exact: true });
          await expect(copy).toBeFocused();
          await expect(dialog.getByText(questions, { exact: true })).toBeVisible();
          await dialog.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)));
          const box = await copy.boundingBox();
          expect(box?.width).toBeGreaterThanOrEqual(44);
          expect(box?.height).toBeGreaterThanOrEqual(44);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
          await page.screenshot({ path: info.outputPath(`agreement-dialog-${preview ? "preview" : "detail"}-${viewportWidth}-zoom-${zoom}.png`), fullPage: true });
          await page.keyboard.press("Tab");
          expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
          await page.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
        }
        await page.evaluate(() => { document.documentElement.style.zoom = "1"; });
      }
      expect(await agreementSnapshot(f)).toEqual(before);
    });
  }

});
