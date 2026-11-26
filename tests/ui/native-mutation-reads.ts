import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { session, user } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { errorMessage } from "../../lib/errors";
import { nativeNavigationScript, nativeRoute } from "../../lib/native/routes";
import { detailCopy } from "../../lib/copy/detail";
import { sessionCookieSecure } from "../../lib/session-cookie";
import { appOrigin, queryCounterFile } from "./env.mjs";
import { seedHousehold, sessionCookie } from "./session";
import { clearOffers } from "./seed-detail";

async function counter(request: APIRequestContext, endpoint: "counts" | "reset") {
  const { port } = JSON.parse(await readFile(queryCounterFile, "utf8"));
  expect(Number.isInteger(port) && port >= 55000 && port <= 55999).toBe(true);
  const response = await request[endpoint === "reset" ? "post" : "get"](`http://127.0.0.1:${port}/${endpoint}`);
  expect(response.ok()).toBe(true);
  return response.json() as Promise<{ homesLists: number }>;
}

export function nativeMutationReadTests() {
  test.describe("docs/specs/native-apps.md · mutation homes reads", () => {
    for (const client of ["app", "browser"] as const) {
      for (const action of ["Remove home", "Create search", "Create first search"] as const) {
        test(`${client} ${action} keeps its homes-list read budget`, async ({ browser, request }, testInfo) => {
          const seeded = await seedHousehold();
          await clearOffers(seeded.homeId);
          // A realtor owns no search and sees the existing Create search form.
          let cookie = action !== "Remove home" ? seeded.cookies.realtor : seeded.cookies.buyer;
          let newcomerId: string | undefined;
          if (action === "Create first search") {
            newcomerId = crypto.randomUUID();
            const now = new Date();
            await getDb().insert(user).values({ id: newcomerId, email: "newcomer@example.com", name: "Nia", emailVerified: true, createdAt: now, updatedAt: now });
            cookie = await sessionCookie(newcomerId);
          }
          const context = await browser.newContext({ userAgent: client === "app" ? "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)" : "Mozilla/5.0 Safari/605.1.15", serviceWorkers: "block" });
          try {
            await context.addCookies([{ ...cookie, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
            if (client === "app") await context.addInitScript({ content: `window.ReactNativeWebView = { postMessage() {} }; ${nativeNavigationScript(appOrigin)}` });
            const page = await context.newPage();
            const destinations: string[] = [];
            const network: { method: string; path: string; rsc: boolean; navigation: boolean }[] = [];
            let measuring = false;
            await page.route("**/*", async route => {
              const incoming = route.request();
              const url = new URL(incoming.url());
              if (url.origin !== appOrigin) return route.abort();
              if (measuring) network.push({ method: incoming.method(), path: url.pathname, rsc: incoming.headers()["rsc"] === "1", navigation: incoming.isNavigationRequest() });
              const native = nativeRoute(url.href, appOrigin);
              if (client === "app" && measuring && incoming.isNavigationRequest() && incoming.frame() === page.mainFrame() && native) {
                destinations.push(native.path);
                return route.abort();
              }
              return route.continue();
            });
            const detail = `/s/${seeded.searchId}/homes/${seeded.homeId}`;
            await page.goto(action === "Remove home" ? detail : "/");
            await expect(page.getByRole("button", { name: action === "Remove home" ? detailCopy.removeThisHome : "Create search", exact: true })).toBeVisible();
            await page.waitForLoadState("networkidle");
            // Prove the SQL detector sees a real complete homes render, not just an API counter.
            await counter(request, "reset");
            const baseline = await request.get(`/s/${seeded.searchId}`, { headers: { cookie: `${seeded.cookies.buyer.name}=${seeded.cookies.buyer.value}` } });
            expect(baseline.ok()).toBe(true);
            await baseline.text();
            expect((await counter(request, "counts")).homesLists).toBe(1);
            await counter(request, "reset");
            measuring = true;
            if (newcomerId) {
              // Exercise the real cookie-renewal path in the action, after the form rendered.
              await getDb().update(session).set({ createdAt: new Date(Date.now() - 2 * 86_400_000), updatedAt: new Date(Date.now() - 2 * 86_400_000), expiresAt: new Date(Date.now() + 28 * 86_400_000) }).where(eq(session.userId, newcomerId));
            }
            const committed = page.waitForResponse(response => response.request().method() === "POST" && response.request().headers()["next-action"] !== undefined);
            if (action === "Remove home") {
              await page.getByRole("button", { name: detailCopy.removeThisHome, exact: true }).click();
              await page.getByRole("alertdialog").getByRole("button", { name: "Remove home", exact: true }).click();
            } else {
              await page.getByLabel("Search name", { exact: true }).fill("Created in mutation proof");
              await page.getByRole("button", { name: "Create search", exact: true }).click();
            }
            const response = await committed;
            expect(response.ok()).toBe(true);
            let readsBeforeNative: number | null = null;
            let destination: string;
            if (client === "app") {
              await expect.poll(() => destinations[0] ?? nativeRoute(page.url(), appOrigin)?.path ?? "").toMatch(/^\/s\/[0-9a-f-]{36}$/);
              destination = destinations[0] ?? nativeRoute(page.url(), appOrigin)!.path;
              readsBeforeNative = (await counter(request, "counts")).homesLists;
              const api = await request.get(`/api/v1/searches/${destination.split("/")[2]}/homes`, { headers: { cookie: `${cookie.name}=${cookie.value}`, "X-Realti-App": "0.2.0/4" } });
              expect(api.ok()).toBe(true);
              const result = await api.json();
              expect(result.ok).toBe(true);
            } else {
              await expect(page).toHaveURL(new RegExp(`${appOrigin}/s/[0-9a-f-]{36}$`));
              destination = new URL(page.url()).pathname;
              await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
              await page.waitForLoadState("networkidle");
            }
            const reads = (await counter(request, "counts")).homesLists;
            const evidence = testInfo.outputPath("homes-mutation-read-counts.json");
            await writeFile(evidence, JSON.stringify({ client, action, readsBeforeNative, actionRevalidated: response.headers()["x-action-revalidated"], actionRedirect: response.headers()["x-action-redirect"], totalReads: reads, destination, network }, null, 2));
            await testInfo.attach("homes-mutation-read-counts.json", { path: evidence, contentType: "application/json" });
            if (client === "browser" && action === "Remove home") {
              // RLT-165 production trace, 2026-11-26: Next sends the old detail
              // router tree, then Homes with refetch, after the unchanged web
              // removal action revalidates. Preserve that existing 1–2-read
              // behavior; app mutations and browser Create remain exactly one.
              expect(reads).toBeGreaterThanOrEqual(1);
              expect(reads).toBeLessThanOrEqual(2);
              expect(destination).toBe(`/s/${seeded.searchId}`);
              await expect(page.getByRole("heading", { name: "No homes yet", exact: true })).toBeVisible();
              await expect(page.locator(`a[href="${detail}"]`)).toHaveCount(0);
            } else expect(reads).toBe(1);
            if (action === "Remove home") expect(response.headers()["x-action-revalidated"]).toBe("1");
            if (action !== "Remove home" && client === "browser") {
              expect(response.headers()["x-action-redirect"]).toBe(`${destination};push`);
              await expect(page.getByRole("heading", { level: 1, name: "Homes", exact: true })).toBeVisible();
              await expect(page.getByRole("main")).toContainText("Created in mutation proof");
            }
            if (client === "app") expect(readsBeforeNative).toBe(0);
            if (client === "app" && action === "Remove home") {
              const browserContext = await browser.newContext();
              try {
                await browserContext.addCookies([{ ...seeded.cookies.buyer, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
                const browserPage = await browserContext.newPage();
                await browserPage.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
                await browserPage.goto(destination);
                await expect(browserPage.getByRole("link", { name: "Open home", exact: true })).toHaveCount(0);
                await expect(browserPage.getByText("No homes yet", { exact: true })).toBeVisible();
                await browserPage.goto(detail);
                await expect(browserPage.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
                await expect(browserPage.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
              } finally { await browserContext.close(); }
            }
          } finally { await context.close(); }
        });
      }
    }
    for (const client of ["app", "browser"] as const) {
      test(`${client} Create search preserves validation and search-cap errors`, async ({ browser }) => {
        const seeded = await seedHousehold();
        const context = await browser.newContext(client === "app" ? { userAgent: "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)" } : {});
        try {
          await context.addCookies([{ ...seeded.cookies.realtor, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
          if (client === "app") await context.addInitScript({ content: `window.ReactNativeWebView = { postMessage() {} }; ${nativeNavigationScript(appOrigin)}` });
          const page = await context.newPage();
          await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
          await page.goto("/");
          const name = page.getByLabel("Search name", { exact: true });
          await name.fill("x".repeat(81));
          await page.getByRole("button", { name: "Create search", exact: true }).click();
          await expect(page.locator("#search-name-error")).toHaveText(errorMessage("validation"));
          await expect(name).toHaveValue("x".repeat(81));
          await expect(name).toBeFocused();
          await expect(name).toHaveAttribute("aria-invalid", "true");
          const [realtor] = await getDb().select({ id: user.id }).from(user).where(eq(user.email, "realtor@example.com"));
          for (let i = 0; i < 5; i++) expect((await createSearch(realtor.id, `Other tab ${i}`)).ok).toBe(true);
          await name.fill("Sixth search");
          await page.getByRole("button", { name: "Create search", exact: true }).click();
          await expect(page.locator("#search-name-error")).toHaveText(errorMessage("search_cap"));
          await expect(name).toHaveValue("Sixth search");
          await expect(name).toBeFocused();
          await expect(page).toHaveURL(`${appOrigin}/`);
        } finally { await context.close(); }
      });
    }

    test("refuses an unsafe Create search result before router navigation", async ({ browser }) => {
      const seeded = await seedHousehold();
      const context = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)" });
      try {
        await context.addCookies([{ ...seeded.cookies.realtor, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
        await context.addInitScript({ content: `window.ReactNativeWebView = { postMessage() {} }; ${nativeNavigationScript(appOrigin)}` });
        const page = await context.newPage();
        let changed = false;
        const forbidden: string[] = [];
        await page.route("**/*", async route => {
          const incoming = route.request();
          const url = new URL(incoming.url());
          if (url.pathname === "/api/version") { forbidden.push(incoming.method()); return route.abort(); }
          if (url.origin !== appOrigin) return route.abort();
          if (incoming.method() === "POST" && incoming.headers()["next-action"]) {
            const response = await route.fetch();
            const original = await response.text();
            const body = original.replace(/"href":"\/s\/[0-9a-f-]{36}"/, '"href":"/api/version"');
            changed = body !== original;
            return route.fulfill({ response, body });
          }
          return route.continue();
        });
        await page.goto("/");
        await page.getByLabel("Search name", { exact: true }).fill("Malformed destination proof");
        const committed = page.waitForResponse(response => response.request().method() === "POST" && response.request().headers()["next-action"] !== undefined);
        await page.getByRole("button", { name: "Create search", exact: true }).click();
        expect((await committed).ok()).toBe(true);
        await expect(page.getByRole("button", { name: "Create search", exact: true })).toBeEnabled();
        await page.waitForLoadState("networkidle");
        expect(changed).toBe(true);
        expect(forbidden).toEqual([]);
        await expect(page).toHaveURL(`${appOrigin}/`);
      } finally { await context.close(); }
    });

  });
}
