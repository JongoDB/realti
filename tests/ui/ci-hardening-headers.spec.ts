import { expect, test, type APIResponse } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { appOrigin, queryCounterFile } from "./env.mjs";
import { seedBuyerSession } from "./session";
import { expectResponseHeaders } from "./security-headers";

test.describe("docs/specs/ci-hardening.md · RLT-29 production response headers", () => {
  test("HTML, RSC/prefetch, redirects, API, static assets, manifest, icons and error documents carry one policy", async ({ request, page }) => {
    const html = await request.get("/login");
    expect(html.status()).toBe(200);
    expectResponseHeaders(html, "HTML");
    const body = await html.text();
    for (const [kind, path, status] of [
      ["redirect", "/account", 307],
      ["API 200", "/api/version", 200],
      ["API 401", "/api/photos/00000000-0000-4000-8000-000000000001", 401],
      ["API 404", "/api/photos/invalid", 404],
      ["manifest", "/manifest.webmanifest", 200],
      ["icon", "/icon.svg", 200],
      ["public icon", "/icon-192.png", 200],
      ["404 document", "/rlt29-missing-page", 404],
    ] as const) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), kind).toBe(status);
      expectResponseHeaders(response, kind);
    }
    for (const suffix of ["js", "css"]) {
      const asset = body.match(new RegExp(`(?:src|href)="([^\"]+\\.${suffix}(?:\\?[^\"]*)?)"`))?.[1];
      expect(asset, `static ${suffix} exists`).toBeDefined();
      const response = await request.get(asset!.replaceAll("&amp;", "&"));
      expect(response.status()).toBe(200);
      expectResponseHeaders(response, `static ${suffix}`);
    }
    const rsc = await request.get("/login?_rsc=rlt29", { headers: { rsc: "1", "next-router-prefetch": "1" } });
    expect(rsc.status()).toBe(200);
    expect(rsc.headers()["content-type"]).toContain("text/x-component");
    expectResponseHeaders(rsc, "RSC/prefetch");

    const failure = await request.get("/__e2e/observability?failure=server");
    expect([200, 500]).toContain(failure.status());
    expectResponseHeaders(failure, "server error document");
    await page.goto("/__e2e/observability?failure=server");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("API 429 and 500 responses carry the same headers", async ({ request }) => {
    const buyer = await seedBuyerSession();
    const photoPath = "/api/photos/00000000-0000-4000-8000-000000000001";
    const auth = { cookie: `${buyer.cookieName}=${buyer.cookieValue}` };
    expect((await request.get(photoPath, { headers: auth })).status()).toBe(404);
    const { port } = JSON.parse(await readFile(queryCounterFile, "utf8"));
    expect((await request.post(`http://127.0.0.1:${port}/fail-photo-read`)).status()).toBe(204);
    const failedRead = await request.get(photoPath, { headers: auth });
    expect(failedRead.status()).toBe(500);
    expectResponseHeaders(failedRead, "API 500");
    let limited: APIResponse | undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      limited = await request.post("/api/auth/sign-in/email-otp", {
        headers: { origin: appOrigin }, data: { email: "header-check@example.com", otp: "000000" },
      });
      if (limited.status() === 429) break;
    }
    expect(limited!.status()).toBe(429);
    expectResponseHeaders(limited!, "API 429");
  });
});
