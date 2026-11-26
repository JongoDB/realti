import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { homeStaysCopy, photoHelper } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { offersCopy } from "../../lib/copy/rest";
import { errorMessage } from "../../lib/errors";
import { appOrigin } from "./env.mjs";
import { housePicture } from "./pictures";
import { clearOffers, fillCommentAllowance, removeRealtor, seedPhotos } from "./seed-detail";
import { seedRichHousehold, type SessionCookie } from "./session";

// The home detail page (docs/specs/ui-overhaul.md § Home detail) for every role, on phone and
// desktop, against the mockup household (tests/ui/session.ts seedRichHousehold).

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const roles = ["buyer", "partner", "family", "realtor"] as const;
type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

const notes = ["We could go to $505,000 if the inspection is clean.", "Let's hear what Rae finds out about the well first."];

// Serves images locally (the mockup's house drawings, tests/ui/pictures.ts) and records (and
// aborts) any other request that leaves the app's host.
async function serveImages(page: Page) {
  const outbound: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    const local = host === "127.0.0.1" || host === "localhost";
    if (local && !url.includes("/api/photos/")) return route.continue();
    const picture = housePicture(url);
    if (picture) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
    outbound.push(url);
    return route.abort();
  });
  return outbound;
}

async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
}

async function blockingViolations(page: Page) {
  // Let entering sheets and toasts settle, so axe reads their final colors.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

// Arm before an action. Optimistic state and Undo-window expiry are not commit barriers.
function mutationResponse(page: Page) {
  const path = new URL(page.url()).pathname;
  return page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === path);
}

function card(page: Page, title: string) {
  return page.getByRole("region", { name: title, exact: true });
}

test.describe("docs/specs/ui-overhaul.md", () => {
  let rich: Rich;
  let outbound: string[];

  test.beforeEach(async ({ page }) => {
    outbound = await serveImages(page);
    rich = await seedRichHousehold();
  });

  test.afterEach(() => {
    expect(outbound).toEqual([]);
  });

  function home(key: keyof Rich["homes"]) {
    return `/s/${rich.searchId}/homes/${rich.homes[key]}`;
  }

  for (const [size, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`gives each role its cards and tabs, and never household notes to the realtor or family (${size})`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      await page.setViewportSize(viewport);
      for (const role of roles) {
        const household = role === "buyer" || role === "partner";
        await signInAs(context, rich.cookies[role]);
        await open(page, home("dogwood"));

        await expect(page.getByRole("heading", { level: 1, name: "118 Dogwood Hollow Rd" })).toBeVisible();
        for (const title of [detailCopy.verdictTitle, detailCopy.fitTitle, detailCopy.factsTitle]) {
          await expect(card(page, title), `${role} ${title}`).toBeVisible();
        }
        await expect(card(page, detailCopy.verdictTitle).getByText(detailCopy.notVoted)).toBeVisible();
        const conversation = page.getByRole("region", { name: detailCopy.conversation });
        const tabs = conversation.getByRole("tab");
        await expect(tabs).toHaveText(
          household ? [detailCopy.commentsTab(4), detailCopy.notesTab(2)] : [detailCopy.commentsTab(4)],
        );
        if (household) {
          await conversation.getByRole("tab", { name: detailCopy.notesTab(2) }).click();
          for (const note of notes) await expect(conversation.getByText(note)).toBeVisible();
          await expect(conversation.getByText(detailCopy.notesHelper("Rae"))).toBeVisible();
        } else {
          const markup = await page.content();
          for (const note of notes) expect(markup, role).not.toContain(note.replaceAll("'", "&#x27;"));
          for (const note of notes) expect(markup, role).not.toContain(note);
          expect(markup, role).not.toContain(detailCopy.notesHelper("Rae"));
        }
        await expect(card(page, detailCopy.factsTitle).getByRole("link", { name: detailCopy.editFacts })).toHaveCount(
          household ? 1 : 0,
        );

        // Dogwood's request was sent to Rae: family sees nothing of it.
        const request = card(page, detailCopy.requestTitle);
        await expect(request).toHaveCount(role === "family" ? 0 : 1);
        await expect(request.getByRole("button", { name: offersCopy.withdraw })).toHaveCount(role === "buyer" ? 1 : 0);
        // The realtor's Confirm, worded as on Offers (docs/specs/ui-overhaul.md § Offers).
        await expect(request.getByRole("button", { name: offersCopy.confirm })).toHaveCount(role === "realtor" ? 1 : 0);
        if (role !== "family") {
          await expect(request.getByText(role === "realtor" ? "Waiting on you" : "Waiting on Rae")).toBeVisible();
          await expect(request.getByRole("list", { name: offersCopy.progress }).getByRole("listitem")).toHaveText([
            /^Saved\s*[A-Z][a-z]{2} \d{1,2}$/,
            role === "realtor" ? /^Sent to you\s*[A-Z][a-z]{2} \d{1,2}$/ : /^Sent to Rae\s*[A-Z][a-z]{2} \d{1,2}$/,
            role === "realtor" ? /^You confirm\s*Not yet$/ : /^Rae confirms\s*Not yet$/,
          ]);
        }
        // The phone and desktop layouts each hold the sentence; one shows at a time.
        await expect(page.getByText(homeStaysCopy).filter({ visible: true })).toHaveCount(household ? 1 : 0);

        const votes = page.getByRole("group", { name: detailCopy.yourVote });
        await expect(votes).toHaveCount(1);
        for (const choice of ["Yes", "Maybe", "No"]) {
          const box = await votes.getByRole("button", { name: choice, exact: true }).boundingBox();
          expect(box?.height ?? 0, `${role} ${choice}`).toBeGreaterThanOrEqual(size === "phone" ? 48 : 46);
        }
        if (size === "phone") {
          // The vote bar replaces the tab bar here; the hero has the back control.
          await expect(page.locator('[data-slot="tab-bar"]')).toHaveCount(0);
          await expect(page.getByRole("navigation", { name: "Search sections" })).toHaveCount(0);
          await expect(page.locator('[data-slot="vote-bar"]')).toBeVisible();
          await expect(page.getByRole("link", { name: detailCopy.backToHomes })).toBeVisible();
        } else {
          await expect(page.getByRole("navigation", { name: "Search sections" })).toBeVisible();
          await expect(page.getByRole("complementary", { name: detailCopy.decide })).toBeVisible();
          await expect(page.getByRole("link", { name: detailCopy.allHomes })).toBeVisible();
        }

        expect(await blockingViolations(page), `${role} on ${size}`).toEqual([]);
      }
    });
  }

  test("votes from the phone bar, then Undo puts it back", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("brantley"));
    const bar = page.locator('[data-slot="vote-bar"]');
    const yes = bar.getByRole("button", { name: "Yes", exact: true });
    await expect(yes).toHaveAttribute("aria-pressed", "false");
    await yes.click();
    await expect(yes).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(detailCopy.voted("yes"))).toBeVisible();
    await expect(card(page, detailCopy.verdictTitle)).toContainText("Bea (you)Yes");
    await expect(card(page, detailCopy.verdictTitle)).toContainText("1 yes");
    const undoResponse = mutationResponse(page);
    await page.getByRole("button", { name: detailCopy.undo }).click();
    await expect(yes).toHaveAttribute("aria-pressed", "false");
    await expect(card(page, detailCopy.verdictTitle)).toContainText("No votes yet");
    expect((await undoResponse).ok()).toBe(true);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute("aria-pressed", "false");

    // A vote that saves stays after a reload.
    const voteResponse = mutationResponse(page);
    await bar.getByRole("button", { name: "Maybe", exact: true }).click();
    await expect(page.getByText(detailCopy.voted("maybe"))).toBeVisible();
    expect((await voteResponse).ok()).toBe(true);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Maybe", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("speaks to the realtor about her own comments and vote note, never as Rae", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.realtor);
    await open(page, home("dogwood"));
    const field = page.getByRole("textbox", { name: detailCopy.commentEveryone });
    await expect(field).toHaveAttribute("placeholder", detailCopy.commentEveryone);
    await page.locator('[data-slot="vote-bar"]').getByRole("button", { name: detailCopy.editVoteNote }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.voteNoteTitle });
    await expect(sheet.getByText(detailCopy.voteNoteHelperEveryone, { exact: true })).toBeVisible();
    await expect(page.getByText(/Rae can see|including Rae/)).toHaveCount(0);
  });

  test("votes from the desktop panel and edits the vote note in its sheet", async ({ page, context }) => {
    await page.setViewportSize(desktop);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("dogwood"));
    const panel = page.getByRole("complementary", { name: detailCopy.decide });
    await expect(panel.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: detailCopy.editYourVoteNote }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.voteNoteTitle });
    await expect(sheet.getByText(detailCopy.voteNoteHelper("Rae"))).toBeVisible();
    const note = sheet.getByLabel(detailCopy.voteNoteLabel);
    await expect(note).toHaveValue("The barn could be Pat's shop. Porch faces west.");
    expect(await blockingViolations(page)).toEqual([]);
    await note.fill("Love the barn.");
    await sheet.getByRole("button", { name: detailCopy.saveVoteNote }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText(detailCopy.voteNoteSaved)).toBeVisible();
    await expect(card(page, detailCopy.verdictTitle)).toContainText("Love the barn.");

    // Clear vote deletes the vote and its note; Undo restores both.
    await panel.getByRole("button", { name: detailCopy.editYourVoteNote }).click();
    await page.getByRole("dialog").getByRole("button", { name: detailCopy.clearVote }).click();
    await expect(panel.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText(detailCopy.voteCleared)).toBeVisible();
    // The pressed state is optimistic; reload only after the Undo mutation commits.
    const undoResponse = mutationResponse(page);
    await page.getByRole("button", { name: detailCopy.undo }).click();
    expect((await undoResponse).ok()).toBe(true);
    await expect(panel.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(card(page, detailCopy.verdictTitle)).toContainText("Love the barn.");
  });

  test("keeps a comment that fails, says why, and posts one that works", async ({ page, context }) => {
    await fillCommentAllowance(rich.users.buyer, rich.searchId, rich.homes.mill);
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("brantley"));
    const conversation = page.getByRole("region", { name: detailCopy.conversation });
    const field = conversation.getByRole("textbox", { name: detailCopy.commentLabel("Rae") });
    await expect(field).toHaveAttribute("placeholder", detailCopy.commentPlaceholder("Rae"));
    await field.fill("Can we see it Saturday?");
    await conversation.getByRole("button", { name: detailCopy.postComment }).click();
    await expect(conversation.getByRole("alert")).toHaveText(errorMessage("comment_rate"));
    await expect(field).toHaveValue("Can we see it Saturday?");
    await expect(field).toHaveAttribute("aria-invalid", "true");

    // Someone with comments left posts the same text.
    await signInAs(context, rich.cookies.partner);
    await open(page, home("brantley"));
    await field.fill("   ");
    await conversation.getByRole("button", { name: detailCopy.postComment }).click();
    await expect(conversation.getByRole("alert")).toHaveText(errorMessage("validation"));
    await expect(field).toHaveValue("   ");
    await field.fill("Can we see it Saturday?");
    await conversation.getByRole("button", { name: detailCopy.postComment }).click();
    await expect(page.getByText(detailCopy.commentPosted)).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(conversation.getByText("Can we see it Saturday?")).toBeVisible();
    await expect(conversation.getByRole("tab", { name: detailCopy.commentsTab(1) })).toBeVisible();

    // Deleting asks nothing; it offers Undo instead, then deletes.
    await conversation.getByRole("button", { name: detailCopy.threadActions("Pat") }).click();
    await page.getByRole("menuitem", { name: detailCopy.deleteComment }).click();
    await expect(conversation.getByText("Can we see it Saturday?")).toHaveCount(0);
    await expect(conversation.getByRole("tab", { name: detailCopy.commentsTab(0) })).toBeVisible();
    await page.getByRole("button", { name: detailCopy.undo }).click();
    await expect(conversation.getByText("Can we see it Saturday?")).toBeVisible();
    await conversation.getByRole("button", { name: detailCopy.threadActions("Pat") }).click();
    const deleteResponse = mutationResponse(page);
    await page.getByRole("menuitem", { name: detailCopy.deleteComment }).click();
    await expect(page.getByText(detailCopy.commentDeleted)).toBeVisible();
    await expect(page.getByText(detailCopy.commentDeleted)).toHaveCount(0, { timeout: 10_000 });
    expect((await deleteResponse).ok()).toBe(true);
    await page.reload();
    await expect(conversation.getByText("Can we see it Saturday?")).toHaveCount(0);
    await expect(conversation.getByRole("tab", { name: detailCopy.commentsTab(0) })).toBeVisible();
  });

  test("shares the page with the share sheet or copies its link, and copies the address", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: appOrigin });
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("dogwood"));
    // No share sheet here, so Share copies the link.
    await page.evaluate(() => Object.defineProperty(navigator, "share", { value: undefined, configurable: true }));
    await page.getByRole("button", { name: detailCopy.share }).click();
    await expect(page.getByText(detailCopy.linkCopied)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());

    await page.getByRole("button", { name: detailCopy.copyAddress }).click();
    await expect(page.getByText(detailCopy.addressCopied)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("118 Dogwood Hollow Rd, Mooresville, NC 28115");

    // With a share sheet, Share hands it the page.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: ShareData) => {
          (window as unknown as { shared: ShareData }).shared = data;
        },
      });
    });
    await page.getByRole("button", { name: detailCopy.share }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { shared?: ShareData }).shared))
      .toEqual({ title: "118 Dogwood Hollow Rd", url: page.url() });

    const listing = page.getByRole("link", { name: "Open on Zillow" });
    await expect(listing).toHaveAttribute("target", "_blank");
    await expect(listing).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("fits from 320px to 1920px with no sideways scroll", async ({ page, context }) => {
    await signInAs(context, rich.cookies.buyer);
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const key of ["dogwood", "mill"] as const) {
        await open(page, home(key));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${key} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });

  test("opens the offer sheet, closes it with Back, then saves and sends the request", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("brantley"));
    const url = page.url();
    await page.getByRole("button", { name: detailCopy.askToWrite("Rae") }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.offerSheetTitle("Rae") });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(detailCopy.offerDisclaimer("Rae"))).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
    await sheet.getByLabel(detailCopy.yourPrice).fill("10.999");
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    expect(page.url()).toBe(url);

    // What was typed is still there, and a bad price stays put with its error.
    await page.getByRole("button", { name: detailCopy.askToWrite("Rae") }).click();
    const price = sheet.getByLabel(detailCopy.yourPrice);
    await expect(price).toHaveValue("10.999");
    await sheet.getByRole("button", { name: "Inspection" }).click();
    await sheet.getByRole("button", { name: detailCopy.saveDraft }).click();
    await expect(sheet.getByRole("alert")).toHaveText(errorMessage("validation"));
    await expect(price).toHaveValue("10.999");
    await expect(sheet.getByRole("button", { name: "Inspection" })).toHaveAttribute("aria-pressed", "true");

    await price.fill("430,000");
    await sheet.getByRole("button", { name: detailCopy.saveDraft }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText(detailCopy.draftSaved)).toBeVisible();
    const request = card(page, detailCopy.requestTitle);
    await expect(request).toContainText(offersCopy.status.draft);
    await expect(request).toContainText("$430,000");
    await expect(request).toContainText("Inspection");
    await request.getByRole("button", { name: detailCopy.sendTo("Rae") }).click();
    // The toast; the progress line's "Sent to Rae" step reads the same.
    await expect(page.getByRole("region", { name: /^Notifications/ }).getByText(detailCopy.sentTo("Rae"))).toBeVisible();
    await expect(request).toContainText(offersCopy.status.sent({ name: "Rae", you: false }));
    await expect(request.getByRole("list", { name: offersCopy.progress }).getByRole("listitem").nth(1)).toHaveText(
      /^Sent to Rae\s*[A-Z][a-z]{2} \d{1,2}$/,
    );
    // A sent request keeps the home.
    await expect(page.getByText(homeStaysCopy).filter({ visible: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: detailCopy.removeThisHome })).toHaveCount(0);
  });

  for (const [size, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`an unknown fit row opens Edit facts on that fact, ready to type, on ${size}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.buyer);
      await open(page, home("mill"));
      const rule = "2-car garage or more";
      await card(page, detailCopy.fitTitle).getByRole("link", { name: detailCopy.addFactLabel(rule) }).click();
      await expect(page).toHaveURL(`${appOrigin}${home("mill")}/edit?focus=garageStalls#garageStalls`);

      // Garage stalls is under More facts: that opens, and the field has the cursor.
      await expect(page.locator('[data-fact-row="more"]')).toHaveAttribute("aria-expanded", "true");
      const stalls = page.getByLabel("Garage stalls", { exact: true });
      await expect(stalls).toBeFocused();
      await expect(stalls).toBeInViewport();
      await page.keyboard.type("2");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Save home" }).click();
      await expect(page).toHaveURL(`${appOrigin}${home("mill")}`);
      const fit = card(page, detailCopy.fitTitle);
      await expect(fit.getByRole("link", { name: detailCopy.addFactLabel(rule) })).toHaveCount(0);
      await expect(fit.getByRole("listitem").filter({ hasText: rule })).toContainText("2");
    });
  }

  for (const [size, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`the realtor confirms from the home page in the Offers screen's words on ${size}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await signInAs(context, rich.cookies.realtor);
      await open(page, home("dogwood"));
      const request = card(page, detailCopy.requestTitle);
      await expect(request.getByText("Waiting on you")).toBeVisible();
      await expect(request.getByText(offersCopy.confirmNote("Bea"))).toBeVisible();
      await expect(request.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);
      await request.getByLabel(detailCopy.confirmNoteLabel("Bea")).fill("Pulling comps tonight.");
      await request.getByRole("button", { name: offersCopy.confirm }).click();
      await expect(page.getByText(offersCopy.toast.confirmed, { exact: true })).toBeVisible();
      await expect(request.getByText("Confirmed by you")).toBeVisible();
      await expect(request.getByRole("list", { name: offersCopy.progress }).getByRole("listitem").nth(2)).toHaveText(
        /^You confirm\s*[A-Z][a-z]{2} \d{1,2}$/,
      );
      await expect(request.getByRole("button", { name: offersCopy.confirm })).toHaveCount(0);
      // Her own note reads as hers (docs/specs/ui-overhaul.md § Copy).
      await expect(request).toContainText("You: Pulling comps tonight.");
      if (size === "desktop") {
        await expect(page.getByRole("complementary", { name: detailCopy.decide }).getByText("Confirmed by you")).toBeVisible();
      }
      expect(await blockingViolations(page)).toEqual([]);

      // The buyer reads the same status on the home page and on Offers.
      await signInAs(context, rich.cookies.buyer);
      await open(page, home("dogwood"));
      const buyerRequest = card(page, detailCopy.requestTitle);
      await expect(buyerRequest.getByText("Confirmed by Rae")).toBeVisible();
      await expect(buyerRequest.getByRole("list", { name: offersCopy.progress }).getByRole("listitem").nth(2)).toHaveText(
        /^Rae confirms\s*[A-Z][a-z]{2} \d{1,2}$/,
      );
      await open(page, `/s/${rich.searchId}/offers`);
      await expect(
        page.getByRole("article").filter({ has: page.getByRole("link", { name: "118 Dogwood Hollow Rd", exact: true }) }),
      ).toContainText("Confirmed by Rae");
    });
  }

  test("removes a home only after the confirm dialog", async ({ page, context }) => {
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.partner);
    await open(page, home("brantley"));
    await page.getByRole("button", { name: detailCopy.removeThisHome }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove 2210 Brantley Rd?" });
    await expect(confirm).toContainText("Votes, notes, and comments on it are deleted.");
    expect(await blockingViolations(page)).toEqual([]);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "2210 Brantley Rd" })).toBeVisible();

    // The More menu has it too.
    await page.getByRole("button", { name: detailCopy.moreActions, exact: true }).click();
    await page.getByRole("menuitem", { name: "Remove home" }).click();
    await confirm.getByRole("button", { name: "Remove home" }).click();
    await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}`);
    await expect(page.getByText(detailCopy.homeRemoved)).toBeVisible();
    await open(page, home("brantley"));
    await expect(page.getByRole("heading", { level: 1, name: "2210 Brantley Rd" })).toHaveCount(0);
  });

  // Brantley's 13 listing photos come first, then Pat's 2 (docs/specs/listing-gallery.md).
  test("counts photos as you swipe and opens them full screen, with delete where allowed", async ({ page, context }) => {
    await seedPhotos(rich.homes.brantley, rich.users.partner, 2);
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("brantley"));
    const counter = page.locator('[data-slot="photo-count"]');
    const credit = page.locator('[data-slot="photo-credit"]');
    await expect(counter).toHaveText("1 / 15");
    await expect(credit).toHaveText("Image via Zillow");
    const strip = page.getByRole("button", { name: /^Open photo 1 of / }).locator("..");
    await strip.evaluate((element) => element.scrollTo({ left: element.clientWidth, behavior: "instant" }));
    await expect(counter).toHaveText("2 / 15");
    await strip.evaluate((element) => element.scrollTo({ left: element.scrollWidth, behavior: "instant" }));
    await expect(counter).toHaveText("15 / 15");
    // A household photo, last, credits who added it.
    await expect(credit).toHaveText("Added by Pat");

    await page.getByRole("button", { name: detailCopy.openPhoto(15, 15) }).click();
    await expect(page.getByRole("dialog", { name: `${detailCopy.photosTitle}, 15 of 15` })).toBeVisible();
    const viewer = page.getByRole("dialog");
    await expect(viewer.getByText("Added by Pat")).toBeVisible();
    await expect(viewer.getByRole("link", { name: "View on Zillow" })).toHaveCount(0);
    await viewer.getByRole("button", { name: detailCopy.deletePhoto }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: detailCopy.deletePhoto }).click();
    await expect(page.getByText(detailCopy.photoDeleted)).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // The viewer moved to Pat's other photo.
    await expect(page.getByRole("dialog", { name: `${detailCopy.photosTitle}, 14 of 14` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(counter).toHaveText("14 / 14");

    await strip.evaluate((element) => element.scrollTo({ left: 0, behavior: "instant" }));
    await page.getByRole("button", { name: detailCopy.openPhoto(1, 14) }).click();
    await expect(page.getByRole("dialog", { name: `${detailCopy.photosTitle}, 1 of 14` })).toBeVisible();
    // A listing photo: credited, linked to the listing, and never deletable.
    await expect(viewer.getByText("Image via Zillow")).toBeVisible();
    await expect(viewer.getByRole("button", { name: detailCopy.deletePhoto })).toHaveCount(0);
    await expect(viewer.getByText(photoHelper)).toBeVisible();
    await expect(viewer.getByRole("button", { name: detailCopy.addPhotos })).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
    await page.goBack();
    await expect(viewer).toHaveCount(0);

    for (const role of ["family", "realtor"] as const) {
      await signInAs(context, rich.cookies[role]);
      await open(page, home("brantley"));
      await page.getByRole("button", { name: detailCopy.openPhoto(1, 14) }).click();
      await expect(viewer.getByRole("button", { name: detailCopy.addPhotos }), role).toHaveCount(0);
      await viewer.getByRole("region", { name: detailCopy.photosTitle }).evaluate((element) =>
        element.scrollTo({ left: element.scrollWidth, behavior: "instant" }),
      );
      await expect(viewer.getByText("Added by Pat"), role).toBeVisible();
      await expect(viewer.getByRole("button", { name: detailCopy.deletePhoto }), role).toHaveCount(0);
      await page.keyboard.press("Escape");
    }

    await page.setViewportSize(desktop);
    await open(page, home("brantley"));
    await page.getByRole("button", { name: detailCopy.allPhotos(14) }).click();
    await expect(page.getByRole("dialog", { name: `${detailCopy.photosTitle}, 1 of 14` })).toBeVisible();
    expect(await blockingViolations(page)).toEqual([]);
  });

  // The upload's network is stubbed: the token route answers that the home is full, so nothing
  // reaches Blob storage. tests/homes/photo-upload.test.ts and tests/homes/detail-actions.test.ts
  // cover the full flow without a network.
  test("says why a photo upload was refused", async ({ page, context }) => {
    await page.route("**/api/photos/token", (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ ok: false, code: "photo_cap" }) }),
    );
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.partner);
    await open(page, home("mill"));
    await page.getByRole("button", { name: detailCopy.addPhotos }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer.getByText(photoHelper)).toBeVisible();
    await viewer.locator('input[type="file"]').setInputFiles({
      name: "porch.png",
      mimeType: "image/png",
      buffer: await sharp({ create: { width: 4, height: 4, channels: 3, background: "#cc3300" } }).png().toBuffer(),
    });
    await expect(viewer.getByRole("alert")).toHaveText(errorMessage("photo_cap"));
  });

  test("with no realtor, asks the buyer to invite one and lets them start a draft only", async ({ page, context }) => {
    await removeRealtor(rich.searchId, rich.users.realtor);
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("brantley"));
    const offer = page.getByRole("region", { name: detailCopy.offerTitle });
    await expect(offer).toContainText(detailCopy.inviteRealtorBody);
    await offer.getByRole("button", { name: detailCopy.startDraft }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.startDraft });
    await expect(sheet).toBeVisible();
    const send = sheet.getByRole("button", { name: detailCopy.sendTo("your buyer's agent") });
    await expect(send).toBeDisabled();
    await expect(send).toHaveAccessibleDescription(offersCopy.inviteBeforeSending);
    expect(await blockingViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);

    // Invite buyer's agent opens People with the invite sheet on Realtor.
    await offer.getByRole("link", { name: detailCopy.inviteRealtor }).click();
    const invite = page.getByRole("dialog", { name: "Invite someone" });
    await expect(invite).toBeVisible();
    await expect(invite.getByRole("radio", { name: "Buyer's agent" })).toHaveAttribute("aria-checked", "true");
    await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/members`);
    await page.keyboard.press("Escape");
    await expect(invite).toHaveCount(0);
    await expect(page).toHaveURL(`${appOrigin}/s/${rich.searchId}/members`);
  });

  test("keeps the mockup's offer card for the buyer when a home has no request", async ({ page, context }) => {
    await clearOffers(rich.homes.dogwood);
    await page.setViewportSize(phone);
    await signInAs(context, rich.cookies.buyer);
    await open(page, home("dogwood"));
    const offer = page.getByRole("region", { name: detailCopy.offerTitle });
    await expect(offer).toContainText(detailCopy.offerBody("Rae"));
    await expect(offer.getByRole("button", { name: detailCopy.askToWrite("Rae") })).toBeVisible();
    await expect(page.getByRole("button", { name: detailCopy.removeThisHome })).toBeVisible();
    await page.setViewportSize(desktop);
    await expect(offer).toBeHidden();
    const panel = page.getByRole("complementary", { name: detailCopy.decide });
    await expect(panel.getByRole("button", { name: detailCopy.askToWrite("Rae") })).toBeVisible();
    await expect(panel).toContainText(detailCopy.offerDisclaimer("Rae"));
    await expect(panel).toContainText("$162 per sqft");
  });
});
