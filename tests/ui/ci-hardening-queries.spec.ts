import { expect, test, type APIRequestContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { householdNotes, memberships, offerIntents, photos, session } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { queryCounterFile } from "./env.mjs";
import { seedQueryHousehold } from "./query-fixture";

async function counter() {
  const { port } = JSON.parse(await readFile(queryCounterFile, "utf8"));
  return `http://127.0.0.1:${port}`;
}
async function counts(request: APIRequestContext) {
  const response = await request.get(`${await counter()}/counts`);
  expect(response.ok()).toBe(true);
  return response.json();
}
async function html(request: APIRequestContext, path: string, cookie: { name: string; value: string }) {
  const response = await request.get(path, { headers: { cookie: `${cookie.name}=${cookie.value}` } });
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toContain("118 Dogwood Hollow Rd");
  return body;
}
// Wait for the existing after() enrichment work too; never reset while it is running.
async function settled(request: APIRequestContext) {
  let previous = await counts(request);
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    const next = await counts(request);
    if (JSON.stringify(next) === JSON.stringify(previous)) return next;
    previous = next;
  }
  throw new Error("query counter did not settle");
}

test.describe("docs/specs/ci-hardening.md · RLT-31 request reads", () => {
  test("a real render shares one membership row across alternating fresh role allowlists", async ({ request }) => {
    const rich = await seedQueryHousehold(1);
    for (const role of ["buyer", "partner", "family", "realtor"] as const) {
      const cookie = rich.cookies[role];
      const path = `/__e2e/request-policies?searchId=${rich.searchId}`;
      const warm = await request.get(path, { headers: { cookie: `${cookie.name}=${cookie.value}` } });
      expect(warm.status()).toBe(200);
      await warm.text();
      await settled(request);
      await request.post(`${await counter()}/reset`);
      const response = await request.get(path, { headers: { cookie: `${cookie.name}=${cookie.value}` } });
      expect(response.status()).toBe(200);
      expect((await response.text()).replace(/<!--.*?-->/g, "")).toContain("allowed:true|denied:false|again:true");
      const measured = await settled(request);
      expect(measured.sessions).toBe(1);
      expect(measured.memberships).toBe(1);
    }
  });

  test("isolated production HTML: measured buyer routes and constant list batching", async ({ request }, testInfo) => {
    const measurements = [];
    for (const size of [20, 1, 200]) {
      const rich = await seedQueryHousehold(size);
      for (const route of size === 20 ? ["list", "detail"] : ["list"]) {
        const path = `/s/${rich.searchId}${route === "detail" ? `/homes/${rich.homes.dogwood}` : ""}`;
        await html(request, path, rich.cookies.buyer);
        await settled(request);
        const samples = [];
        for (let sample = 0; sample < 3; sample++) {
          await request.post(`${await counter()}/reset`);
          await html(request, path, rich.cookies.buyer);
          samples.push(await settled(request));
        }
        expect(samples[1]).toEqual(samples[0]);
        expect(samples[2]).toEqual(samples[0]);
        measurements.push({ size, route, samples });
      }
    }
    console.log("RLT31_MEASUREMENTS", JSON.stringify(measurements));
    await testInfo.attach("query-counts", { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
    for (const item of measurements) {
      expect(item.samples[0].sessions).toBe(1);
      expect(item.samples[0].memberships - item.samples[0].backgroundMemberships).toBe(1);
      // Ceilings come from the candidate's three stable samples (14 list / 30 detail).
      expect(item.samples[0].total).toBeLessThanOrEqual(item.route === "detail" ? 30 : 14);
      expect(item.samples[0].total).toBeLessThan(item.route === "detail" ? 40 : 26);
      expect(item.samples[0].writes).toBe(0);
      if (item.route === "list") {
        expect(item.samples[0].batches).toEqual({ photos: 1, votes: 1, comments: 1, offers: 1 });
      }
    }
    expect(measurements[2].samples[0].batches).toEqual(measurements[3].samples[0].batches);
  });

  test("separate renders isolate viewers/searches and immediately observe role changes, removal and device revocation, including photos", async ({ request }) => {
    const rich = await seedQueryHousehold(20);
    const db = getDb();
    const path = `/s/${rich.searchId}/homes/${rich.homes.dogwood}`;
    await db.update(householdNotes).set({ body: "RLT31_PRIVATE_HOUSEHOLD_CANARY" });
    const headers = (role: keyof typeof rich.cookies) => ({ cookie: `${rich.cookies[role].name}=${rich.cookies[role].value}` });
    const read = async (role: keyof typeof rich.cookies, url = path) => {
      const response = await request.get(url, { headers: headers(role), maxRedirects: 0 });
      return { status: response.status(), body: await response.text() };
    };
    expect((await read("buyer")).body).toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
    for (const role of ["family", "realtor"] as const) {
      const response = await read(role);
      expect(response.status).toBe(200);
      expect(response.body).not.toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
    }
    await db.update(offerIntents).set({ status: "draft", sentAt: null, note: "RLT31_PRIVATE_DRAFT_CANARY" });
    expect((await read("buyer")).body).toContain("RLT31_PRIVATE_DRAFT_CANARY");
    expect((await read("partner")).body).toContain("RLT31_PRIVATE_DRAFT_CANARY");
    for (const role of ["family", "realtor"] as const) {
      expect((await read(role)).body).not.toContain("RLT31_PRIVATE_DRAFT_CANARY");
    }
    const scope = and(eq(memberships.userId, rich.users.partner), eq(memberships.searchId, rich.searchId));
    expect((await read("partner")).body).toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
    await db.update(memberships).set({ role: "family" }).where(scope);
    expect((await read("partner")).body).not.toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
    await db.update(memberships).set({ role: "partner" }).where(scope);
    expect((await read("partner")).body).toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");

    const other = await createSearch(rich.users.family, "RLT31_OTHER_SEARCH_CANARY");
    if (!other.ok) throw new Error(other.code);
    // Next can send the stream's 200 headers before notFound(). Assert the denial document too.
    const assertDenied = (response: { status: number; body: string }) => {
      expect([200, 404]).toContain(response.status);
      expect(response.body).toContain("Page not found");
      expect(response.body).not.toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
    };
    const otherSearch = await read("buyer", `/s/${other.searchId}`);
    assertDenied(otherSearch);
    expect(otherSearch.body).not.toContain("RLT31_OTHER_SEARCH_CANARY");
    assertDenied(await read("family", `/s/${other.searchId}/homes/${rich.homes.dogwood}`));

    const [photo] = await db.select().from(photos).where(eq(photos.homeId, rich.homes.dogwood));
    await db.update(memberships).set({ removedAt: new Date() }).where(scope);
    assertDenied(await read("partner"));
    expect((await read("partner", `/api/photos/${photo.id}`)).status).toBe(404);
    await db.delete(session).where(eq(session.token, rich.cookies.buyer.value.split(".")[0]));
    for (const url of [path, `/s/${rich.searchId}`]) {
      const response = await read("buyer", url);
      expect([200, 307]).toContain(response.status);
      expect(response.body).not.toContain("RLT31_PRIVATE_HOUSEHOLD_CANARY");
      expect(response.body).not.toContain("RLT31_PRIVATE_DRAFT_CANARY");
      if (response.status === 200) {
        expect(response.body).toContain("/login?callbackUrl");
        expect(response.body).toMatch(/NEXT_REDIRECT|http-equiv="refresh"/);
      }
    }
    expect((await read("buyer", `/api/photos/${photo.id}`)).status).toBe(401);
  });
});
