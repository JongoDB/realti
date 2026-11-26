import { readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../../lib/db/client";
import { homes, photos } from "../../lib/db/schema";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { appOrigin, appPort, databaseUrl, dbPort, queryCounterFile } from "./env.mjs";
import { housePicture } from "./pictures";
import { seedPhotos } from "./seed-detail";
import { seedHousehold } from "./session";

test.describe("docs/specs/native-apps.md · homes request baseline", () => {
  test("web-only open requests one document and one private photo, with no homes API request", async ({ page, context, request }, testInfo) => {
    expect(process.env.E2E).toBe("1");
    expect(process.env.VERCEL).toBeUndefined();
    expect(process.env.VERCEL_ENV).toBeUndefined();
    expect(process.env.DATABASE_URL).toBe(databaseUrl);
    expect(new URL(appOrigin).hostname).toBe("localhost");
    const seeded = await seedHousehold();
    const [home] = await getDb().select().from(homes).where(eq(homes.id, seeded.homeId));
    const [photoId] = await seedPhotos(seeded.homeId, home.savedByUserId, 1);
    const photoPath = `/api/photos/${photoId}`;
    const picture = housePicture(photoPath);
    if (!picture) throw new Error("Missing local house drawing");
    const bytes = await sharp(await picture).webp().toBuffer();
    await getDb().update(photos).set({ byteSize: bytes.byteLength }).where(eq(photos.id, photoId));
    const cookie = seeded.cookies.buyer;
    // Load the route/module graph before filling the server process's memory store.
    const warm = await request.get(photoPath, { headers: { cookie: `${cookie.name}=${cookie.value}` } });
    expect(warm.status()).toBe(404);
    const { port } = JSON.parse(await readFile(queryCounterFile, "utf8"));
    expect(Number.isInteger(port) && port >= 55000 && port <= 55999 && port !== appPort && port !== dbPort).toBe(true);
    const stored = await request.post(`http://127.0.0.1:${port}/seed-blob`, {
      data: { key: `homes/${seeded.homeId}/${photoId}`, contentType: "image/webp", body: bytes.toString("base64") },
    });
    expect(stored.status()).toBe(204);
    await context.addCookies([{ ...cookie, url: appOrigin, httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    let external = 0;
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === appOrigin) return route.continue();
      external++;
      return route.abort();
    });
    const counts = { phase: "web-only-open", document: 0, homesApi: 0, photos: 0 };
    page.on("request", incoming => {
      const url = new URL(incoming.url());
      if (url.origin !== appOrigin) return;
      if (incoming.resourceType() === "document") counts.document++;
      if (/^\/api\/v1\/searches\/[^/]+\/homes(?:\/|$)/.test(url.pathname)) counts.homesApi++;
      if (/^\/api\/photos\/[^/]+$/.test(url.pathname)) counts.photos++;
    });
    const imageResponse = page.waitForResponse(response => new URL(response.url()).pathname === photoPath);
    const document = await page.goto(`/s/${seeded.searchId}`);
    expect(document?.status()).toBe(200);
    expect((await imageResponse).status()).toBe(200);
    await expect.poll(() => page.locator(`img[src="${photoPath}"]`).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    const countsPath = testInfo.outputPath("native-homes-web-request-counts.json");
    await writeFile(countsPath, JSON.stringify(counts, null, 2));
    await testInfo.attach("native-homes-web-request-counts.json", { path: countsPath, contentType: "application/json" });
    expect(external).toBe(0);
    expect(counts).toEqual({ phase: "web-only-open", document: 1, homesApi: 0, photos: 1 });
  });
});
