import { expect, test, type Page } from "@playwright/test";
import { detailCopy } from "../../lib/copy/detail";
import { offersCopy } from "../../lib/copy/rest";
import { appOrigin } from "./env.mjs";
import { seedBuyerSession } from "./session";

async function blockOffHost(page: Page) {
  const outbound: string[] = [];
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") {
      outbound.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  return outbound;
}

async function openSeededHome(page: Page) {
  const seeded = await seedBuyerSession();
  await page.context().addCookies([
    {
      name: seeded.cookieName,
      value: seeded.cookieValue,
      url: appOrigin,
      httpOnly: true,
      sameSite: "Lax",
      secure: false,
    },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/s/${seeded.searchId}/homes/${seeded.homeId}`);
  await page.waitForLoadState("networkidle");
  return seeded;
}

test.describe("docs/specs/ui-overhaul.md", () => {
  test("phone detail vote bar uses the test session and no outbound network", async ({ page }) => {
    const outbound = await blockOffHost(page);
    await openSeededHome(page);
    const bar = page.locator('[data-slot="vote-bar"]');
    const yes = bar.getByRole("button", { name: "Yes", exact: true });
    const maybe = bar.getByRole("button", { name: "Maybe", exact: true });
    const no = bar.getByRole("button", { name: "No", exact: true });
    for (const button of [yes, maybe, no]) {
      const box = await button.boundingBox();
      if (!box) throw new Error("vote button has no box");
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    // The note belongs to a vote, so its button shows once there is one.
    await expect(bar.getByRole("button", { name: detailCopy.addNote })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: detailCopy.commentLabel("Rae") })).toBeVisible();
    await yes.click();
    await expect(yes).toHaveAttribute("aria-pressed", "true");
    await bar.getByRole("button", { name: detailCopy.addNote }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.voteNoteTitle });
    await expect(sheet.getByText(detailCopy.voteNoteHelper("Rae"))).toBeVisible();
    await sheet.getByRole("button", { name: detailCopy.clearVote }).click();
    await expect(yes).toHaveAttribute("aria-pressed", "false");
    await expect(bar.getByRole("button", { name: detailCopy.addNote })).toHaveCount(0);
    expect(outbound).toEqual([]);
  });

  test("draft offer shows the disclaimer and a send control", async ({ page }) => {
    const outbound = await blockOffHost(page);
    await openSeededHome(page);
    await page.getByRole("button", { name: detailCopy.askToWrite("Rae") }).click();
    const sheet = page.getByRole("dialog", { name: detailCopy.offerSheetTitle("Rae") });
    await expect(sheet.getByText(detailCopy.offerDisclaimer("Rae"))).toBeVisible();
    await sheet.getByLabel(detailCopy.yourPrice).fill("900000");
    await sheet.getByRole("button", { name: detailCopy.saveDraft }).click();
    await expect(sheet).toHaveCount(0);
    const card = page.getByRole("region", { name: detailCopy.requestTitle });
    await expect(card.getByText(detailCopy.offerDisclaimer("Rae"))).toBeVisible();
    await expect(card.getByText(offersCopy.status.draft, { exact: true })).toBeVisible();
    const send = card.getByRole("button", { name: detailCopy.sendTo("Rae") });
    await expect(send).toBeVisible();
    const box = await send.boundingBox();
    if (!box) throw new Error("send button has no box");
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    // The vote bar takes the tab bar's place on this page.
    await expect(page.getByRole("navigation", { name: "Search sections" })).toHaveCount(0);
    expect(outbound).toEqual([]);
  });
});
