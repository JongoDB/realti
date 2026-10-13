import { readFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../../lib/db/client";
import { homes, searches } from "../../lib/db/schema";
import { appOrigin } from "./env.mjs";
import { richImages, seedRichHousehold, type SessionCookie } from "./session";

// Seeds and helpers for tests/ui/homes-list.spec.ts, kept apart from tests/ui/session.ts so the
// screen PRs running in parallel don't edit the same seed.

export type RichHousehold = Awaited<ReturnType<typeof seedRichHousehold>>;

// The rich household with Dogwood as the newest home, so best fit (ties go to the newest) puts
// it first, as docs/mockups/Main.dc.html does.
export async function seedMockupList(): Promise<RichHousehold> {
  const rich = await seedRichHousehold();
  await getDb().update(homes).set({ createdAt: new Date() }).where(eq(homes.id, rich.homes.dogwood));
  return rich;
}

// The rich household with every home removed: the brief is saved and everyone is in, so only
// Add a home is left on the buyer's Get started card.
export async function seedEmptyList(): Promise<RichHousehold> {
  const rich = await seedRichHousehold();
  await getDb().execute(
    sql`truncate table offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes cascade`,
  );
  return rich;
}

// The rich household before the buyer saved a brief: no piles and no fit to show.
export async function seedNoBriefList(): Promise<RichHousehold> {
  const rich = await seedMockupList();
  await getDb().update(searches).set({ brief: null }).where(eq(searches.id, rich.searchId));
  return rich;
}

export async function signInAs(context: BrowserContext, cookie: SessionCookie) {
  await context.clearCookies();
  await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: false }]);
}

// The mockup's house drawings (docs/mockups/assets), as JPEGs standing in for listing photos.
const pictures = new Map<string, Promise<Buffer>>();
function picture(name: string) {
  let made = pictures.get(name);
  if (!made) {
    made = readFile(path.join("docs/mockups/assets", `house-${name}.svg`)).then((svg) =>
      sharp(svg).resize(960, 600).jpeg({ quality: 88 }).toBuffer(),
    );
    pictures.set(name, made);
  }
  return made;
}

const pictureFor: Record<string, string> = {
  [richImages.dogwood]: "farmhouse",
  [richImages.saddle]: "craftsman",
  [richImages.brantley]: "ranch",
};

// Serves the rich seed's listing images from local drawings and aborts every other request
// that leaves the app's host. Returns the aborted URLs, which a spec expects to stay empty.
export async function serveListImages(page: Page) {
  const outbound: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const host = new URL(url).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    const name = pictureFor[url];
    if (name) return route.fulfill({ status: 200, contentType: "image/jpeg", body: await picture(name) });
    outbound.push(url);
    return route.abort();
  });
  return outbound;
}
