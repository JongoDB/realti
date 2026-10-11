import { expect, test } from "@playwright/test";
import { clearVoteLabel, notAnOfferDisclaimer, sendToRealtorLabel, voteNoteHelper } from "../../lib/copy";
import { appOrigin } from "./env.mjs";
import { seedBuyerSession } from "./session";

test("phone detail vote bar uses the test session and no outbound network", async ({ page, context }) => {
  const outbound: string[] = [];
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") {
      outbound.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const seeded = await seedBuyerSession();
  await context.addCookies([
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
  const yes = page.getByRole("button", { name: "Yes", exact: true });
  const maybe = page.getByRole("button", { name: "Maybe", exact: true });
  const no = page.getByRole("button", { name: "No", exact: true });
  for (const button of [yes, maybe, no]) {
    const box = await button.boundingBox();
    if (!box) throw new Error("vote button has no box");
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByLabel(voteNoteHelper)).toBeVisible();
  await expect(page.getByRole("button", { name: clearVoteLabel })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Comment" })).toBeVisible();
  await yes.click();
  await expect(page.getByRole("button", { name: clearVoteLabel })).toBeVisible();
  await page.getByRole("button", { name: clearVoteLabel }).click();
  await expect(page.getByRole("button", { name: clearVoteLabel })).toHaveCount(0);
  expect(outbound).toEqual([]);
});

test("draft offer shows the disclaimer and a send control", async ({ page, context }) => {
  const outbound: string[] = [];
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") {
      outbound.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const seeded = await seedBuyerSession();
  await context.addCookies([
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
  await expect(page.getByText(notAnOfferDisclaimer)).toBeVisible();
  await expect(page.getByRole("button", { name: sendToRealtorLabel })).toHaveCount(0);
  await page.getByLabel("Offer price").fill("900000");
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByText(notAnOfferDisclaimer)).toBeVisible();
  const send = page.getByRole("button", { name: sendToRealtorLabel });
  await expect(send).toBeVisible();
  const box = await send.boundingBox();
  if (!box) throw new Error("send button has no box");
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("link", { name: "Offers" })).toBeVisible();
  expect(outbound).toEqual([]);
});
