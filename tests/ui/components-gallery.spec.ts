import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { housePicture } from "./pictures";

// app/%5F_e2e/components: every shared home component in every state, served only with E2E=1.
const gallery = "/__e2e/components";

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

// Serves the gallery's images locally (tests/ui/pictures.ts). Anything else off the app's host, and
// the gallery's deliberately missing images, fail, as a listing site's photo can.
async function serveImages(page: Page) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    const local = host === "127.0.0.1" || host === "localhost";
    if (local && !url.includes("/api/photos/")) return route.continue();
    const picture = url.includes("missing") ? null : housePicture(url);
    if (!picture) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture });
  });
}

// Waits out an element's enter animation, so axe reads its settled colors.
async function settled(page: Page, selector: string) {
  await page.locator(selector).evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}

function section(page: Page, title: string) {
  return page.getByRole("region", { name: title, exact: true });
}

async function blockingViolations(page: Page, include?: string) {
  const builder = new AxeBuilder({ page });
  if (include) builder.include(include);
  const results = await builder.analyze();
  return results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(" ")) }));
}

test.describe("docs/specs/ui-overhaul.md", () => {
  for (const [label, viewport] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    test(`the components gallery has no serious or critical axe violations on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await serveImages(page);
      await page.goto(gallery);
      await expect(page.getByRole("heading", { name: "Components gallery" })).toBeVisible();
      expect(await blockingViolations(page)).toEqual([]);

      // Open states mount in portals: check the confirm dialog and a vote tooltip too.
      await page.getByRole("button", { name: "Remove this home" }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await settled(page, '[role="alertdialog"]');
      expect(await blockingViolations(page, '[role="alertdialog"]')).toEqual([]);
      await page.keyboard.press("Escape");

      await section(page, "VoteStack and VoteSummary").getByText("Bea voted yes").first().locator("..").hover();
      await expect(page.getByRole("tooltip", { name: "Bea voted yes" })).toBeVisible();
      await settled(page, '[data-slot="tooltip-content"]');
      expect(await blockingViolations(page, '[role="tooltip"]')).toEqual([]);
    });
  }

  // docs/specs/listing-gallery.md reverses the cover rule: the listing's first photo, credited,
  // then the household's first upload, then the placeholder.
  test("a home image shows the credited listing photo, then the uploaded cover, then the placeholder", async ({ page }) => {
    await page.setViewportSize(desktop);
    await serveImages(page);
    await page.goto(gallery);
    const images = section(page, "HomeImage");

    const both = images.getByRole("figure").filter({ hasText: "listing photo wins" });
    await expect(both.locator("img")).toHaveAttribute("src", /zillowstatic/);
    await expect(both.getByText("Image via Zillow", { exact: true })).toBeVisible();

    const cover = images.getByRole("figure").filter({ hasText: "uploaded cover, no listing photo" });
    await expect(cover.locator("img")).toHaveAttribute("src", /\/api\/photos\//);
    await expect(cover).not.toContainText("Image via");

    const zillow = images.getByRole("figure").filter({ hasText: "listing image, Image via Zillow" });
    await expect(zillow.locator("img")).toHaveJSProperty("complete", true);
    await expect(zillow.locator("img")).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(zillow.getByText("Image via Zillow", { exact: true })).toBeVisible();

    // The listing site's photo didn't load, so the street and the photo line take its place.
    const broken = images.getByRole("figure").filter({ hasText: "fails to load" });
    await expect(broken.getByText("15 Broken Link Way")).toBeVisible();
    await expect(broken.getByText("No photo yet. Add a photo you took.")).toBeVisible();
    await expect(broken.locator("img")).toHaveCount(0);
    await expect(broken).not.toContainText("Image via");
  });

  test("card photos: the See all panel, credits per photo, and failed photos skipped (docs/specs/listing-gallery.md)", async ({ page }) => {
    await page.setViewportSize(desktop);
    await serveImages(page);
    await page.goto(gallery);
    const photos = section(page, "CardPhotos");
    const state = (label: string) => photos.getByRole("figure").filter({ hasText: label });

    const many = state("13 photos");
    await expect(many.getByRole("img")).toHaveCount(12);
    await expect(many.getByRole("link", { name: "See all 13 photos of 2210 Brantley Rd" })).toBeAttached();

    const mixed = state("then a household photo");
    await expect(mixed.getByText("Image via Zillow", { exact: true })).toBeVisible();
    await mixed.locator('[data-slot="home-image"]').hover();
    await mixed.getByRole("button", { name: "Next photo" }).click();
    await mixed.getByRole("button", { name: "Next photo" }).click();
    await expect(mixed.getByText("Added by Pat", { exact: true })).toBeVisible();

    const skipped = state("fails to load is skipped");
    await expect(skipped.getByRole("img", { name: "23 Loose Shingle Ln, photo 1 of 3" })).toBeVisible();
    await expect(skipped.getByRole("img")).toHaveCount(3);

    const single = state("one photo");
    await expect(single.getByRole("button")).toHaveCount(0);
    await expect(single.locator('[data-slot="photo-dots"]')).toHaveCount(0);

    const none = state("every photo fails");
    await expect(none.getByText("No photo yet.", { exact: true })).toBeVisible();
    await expect(none.locator("img")).toHaveCount(0);
  });

  test("with listing hosts unreachable, every listing image falls back to its placeholder", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return host === "127.0.0.1" || host === "localhost" ? route.continue() : route.abort();
    });
    await page.goto(gallery);
    const cards = section(page, "Cards (composed as in the mockups)");
    for (const street of ["118 Dogwood Hollow Rd", "42 Saddle Creek Ln", "2210 Brantley Rd", "907 Old Mill Ct"]) {
      await cards.getByRole("article").filter({ hasText: street }).first().scrollIntoViewIfNeeded();
    }
    // The desktop grid is in the page too, hidden at this width, so count what's shown.
    await expect(cards.locator("img").filter({ visible: true })).toHaveCount(0);
    await expect(cards.getByText("No photo yet.", { exact: true }).filter({ visible: true })).toHaveCount(4);
    await expect(cards.getByText(/^Image via/).filter({ visible: true })).toHaveCount(0);
  });

  test("vote buttons press and clear like toggles, never as radios", async ({ page }) => {
    await serveImages(page);
    await page.goto(gallery);
    const vote = page.getByRole("group", { name: "Interactive vote" });
    const status = section(page, "VoteButtons").getByRole("status");
    await expect(vote.getByRole("radio")).toHaveCount(0);
    await expect(vote.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
    await expect(status).toHaveText("Voted yes");

    // Pressing the chosen vote again clears it.
    await vote.getByRole("button", { name: "Yes" }).click();
    await expect(status).toHaveText("No vote");
    for (const name of ["Yes", "Maybe", "No"]) {
      await expect(vote.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
    }

    await vote.getByRole("button", { name: "Maybe" }).click();
    await expect(status).toHaveText("Voted maybe");
    await expect(vote.getByRole("button", { name: "Maybe" })).toHaveAttribute("aria-pressed", "true");
    await expect(vote.getByRole("button", { name: "Maybe" })).toBeFocused();

    // A pending group ignores presses and keeps focus where it was.
    const pending = page.getByRole("group", { name: "bar pending" });
    await expect(pending).toHaveAttribute("aria-busy", "true");
    // Playwright waits for aria-disabled buttons to enable, so press it as a person would anyway.
    await pending.getByRole("button", { name: "No" }).click({ force: true });
    await expect(pending.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
    await expect(pending.getByRole("button", { name: "No" })).toBeFocused();
  });

  test("a confirm dialog opens on Cancel, closes on Escape, and runs its action on confirm", async ({ page }) => {
    await serveImages(page);
    await page.goto(gallery);
    const outcome = section(page, "ConfirmDialog").getByRole("status");
    const trigger = page.getByRole("button", { name: "Remove this home" });

    await trigger.click();
    const dialog = page.getByRole("alertdialog", { name: "Remove 118 Dogwood Hollow Rd?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Votes, notes, and comments on it are deleted.");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(outcome).toHaveText("Nothing confirmed yet");

    // Confirm waits for the action, busy, then closes.
    await trigger.click();
    await dialog.getByRole("button", { name: "Remove home" }).click();
    await expect(dialog.getByRole("button", { name: "Remove home" })).toHaveAttribute("aria-busy", "true");
    await expect(dialog).toBeHidden();
    await expect(outcome).toHaveText("Removed 118 Dogwood Hollow Rd");

    // A form action gets its hidden fields.
    await page.getByRole("button", { name: "Remove with a form" }).click();
    const form = page.getByRole("alertdialog", { name: "Remove 907 Old Mill Ct?" });
    await form.getByRole("button", { name: "Remove home" }).click();
    await expect(form).toBeHidden();
    await expect(outcome).toHaveText("Submitted home old-mill");

    // An action that fails leaves the dialog open to try again.
    await page.getByRole("button", { name: "Confirm that fails" }).click();
    const failing = page.getByRole("alertdialog", { name: "Withdraw the request?" });
    await failing.getByRole("button", { name: "Withdraw" }).click();
    await expect(failing.getByRole("button", { name: "Withdraw" })).not.toHaveAttribute("aria-busy", "true");
    await expect(failing).toBeVisible();
    await failing.getByRole("button", { name: "Cancel" }).click();
    await expect(failing).toBeHidden();
  });

  test("toggle chips and switch rows toggle from their whole target", async ({ page }) => {
    await serveImages(page);
    await page.goto(gallery);
    const condo = page.getByRole("button", { name: "Condo" });
    await expect(condo).toHaveAttribute("aria-pressed", "false");
    await condo.click();
    await expect(condo).toHaveAttribute("aria-pressed", "true");
    await condo.click();
    await expect(condo).toHaveAttribute("aria-pressed", "false");

    const quiet = page.getByRole("switch", { name: "Quiet road" });
    await expect(quiet).not.toBeChecked();
    await page.getByText("Quiet road", { exact: true }).click();
    await expect(quiet).toBeChecked();
    const row = await page.locator('[data-slot="switch-row"]').filter({ hasText: "Quiet road" }).boundingBox();
    expect(row?.height).toBeGreaterThanOrEqual(44);
  });
});
