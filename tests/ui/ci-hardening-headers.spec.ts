import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { version } from "../../package.json";
import { appOrigin, queryCounterFile } from "./env.mjs";
import { seedBuyerSession, seedSignInCode } from "./session";
import { expectResponseHeaders } from "./security-headers";
import { isolatedRateLimitResponse } from "./rate-limit-probe";
import { getDb } from "../../lib/db/client";
import { sql } from "drizzle-orm";

test.describe("docs/specs/ci-hardening.md · RLT-29 production response headers", () => {
  test("HTML, RSC/prefetch, redirects, API, static assets, manifest, icons and error documents carry one policy", async ({ request, page }) => {
    const html = await request.get("/login");
    expect(html.status()).toBe(200);
    await expectResponseHeaders(html, "HTML");
    const body = await html.text();
    for (const [kind, path, status] of [
      ["redirect", "/account", 307],
      ["API 200", "/api/version", 200],
      ["API 401", "/api/photos/00000000-0000-4000-8000-000000000001", 401],
      ["API 404", "/api/photos/invalid", 404],
      ["manifest", "/manifest.webmanifest", 200],
      ["icon", "/icon.svg", 200],
      ["public icon", "/icon-192.png", 200],
      ["optimized image", "/_next/image?url=%2Ficon-192.png&w=64&q=75", 200],
      ["404 document", "/rlt29-missing-page", 404],
    ] as const) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), kind).toBe(status);
      await expectResponseHeaders(response, kind);
      if (kind === "optimized image") expect(response.headers()["content-security-policy"]).toBe("script-src 'none'; frame-src 'none'; sandbox; frame-ancestors 'none';");
    }
    const handoff = await request.get("/api/native/handoff?to=%2F", { maxRedirects: 0, headers: { "X-Realti-App": `${version}/4` } });
    expect(handoff.status()).toBe(303);
    await expectResponseHeaders(handoff, "native handoff redirect");
    for (const suffix of ["js", "css"]) {
      const asset = body.match(new RegExp(`(?:src|href)="([^\"]+\\.${suffix}(?:\\?[^\"]*)?)"`))?.[1];
      expect(asset, `static ${suffix} exists`).toBeDefined();
      const response = await request.get(asset!.replaceAll("&amp;", "&"));
      expect(response.status()).toBe(200);
      await expectResponseHeaders(response, `static ${suffix}`);
    }
    const rsc = await request.get("/login?_rsc=rlt29", { headers: { rsc: "1", "next-router-prefetch": "1" } });
    expect(rsc.status()).toBe(200);
    expect(rsc.headers()["content-type"]).toContain("text/x-component");
    await expectResponseHeaders(rsc, "RSC/prefetch");

    const failure = await request.get("/__e2e/observability?failure=server");
    expect([200, 500]).toContain(failure.status());
    await expectResponseHeaders(failure, "server error document");
    await page.goto("/__e2e/observability?failure=server");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("a page redirect carries the policy", async ({ request }) => {
    const buyer = await seedBuyerSession();
    const response = await request.get("/", { maxRedirects: 0, headers: { cookie: `${buyer.cookieName}=${buyer.cookieValue}` } });
    expect([200, 307]).toContain(response.status());
    if (response.status() === 307) expect(new URL(response.headers()["location"], appOrigin).pathname).toBe(`/s/${buyer.searchId}`);
    else expect(await response.text()).toContain("NEXT_REDIRECT");
    await expectResponseHeaders(response, "page redirect");
  });

  test("remote optimization stays off intentionally for listing-photo hosts", async ({ request }, testInfo) => {
    // Next validates this empty allowlist before fetching; no CDN call is possible.
    const { config } = JSON.parse(await readFile(".next/required-server-files.json", "utf8"));
    expect(config.images.remotePatterns).toEqual([]);
    expect(config.images.domains).toEqual([]);
    const url = "/_next/image?url=" + encodeURIComponent("https://photos.zillowstatic.com/rlt29-fixture.jpg") + "&w=64&q=75";
    const response = await request.get(url);
    await testInfo.attach("remote-optimizer-response", { contentType: "application/json", body: JSON.stringify({ status: response.status(), headers: response.headers(), body: await response.text() }) });
    expect(response.status()).toBe(400);
    const page = await request.get("/login");
    expect(response.headers()["content-security-policy"]).toBe(page.headers()["content-security-policy"]);
    await expectResponseHeaders(response, "remote optimization refusal");
  });

  test("framework-generated trailing-slash canonical redirect is outside app header control", async ({ request }, testInfo) => {
    const response = await request.get("/login/", { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(new URL(response.headers()["location"], appOrigin).href).toBe(appOrigin + "/login");
    await testInfo.attach("framework-redirect-headers", { contentType: "application/json", body: JSON.stringify({ status: response.status(), location: response.headers()["location"], csp: response.headers()["content-security-policy"] ?? null, hsts: response.headers()["strict-transport-security"] ?? null, framing: response.headers()["x-frame-options"] ?? null }) });
  });

  test("framework-generated repeated-slash canonical redirects stay on origin", async ({ request }, testInfo) => {
    for (const [index, path] of ["//login", "//evil.example/x", "///evil.example/x"].entries()) {
      // An absolute loopback URL keeps the malformed path from becoming a host.
      const response = await request.get(appOrigin + path, { maxRedirects: 0 });
      expect(response.status()).toBe(308);
      const location = response.headers()["location"];
      expect(location).toMatch(/^\/(?!\/)/);
      expect(new URL(location, appOrigin).origin).toBe(appOrigin);
      if (path === "//login") expect(location).toBe("/login");
      await testInfo.attach(`repeated-slash-response-${index}`, { contentType: "application/json", body: JSON.stringify({ status: response.status(), location, csp: response.headers()["content-security-policy"] ?? null, hsts: response.headers()["strict-transport-security"] ?? null, framing: response.headers()["x-frame-options"] ?? null }) });
    }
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
    await expectResponseHeaders(failedRead, "API 500");
    const beforeProbe = await getDb().execute(sql`select key_hash,count,last_accepted_at,expires_at from auth_rate_limits order by key_hash`);
    const limited = await isolatedRateLimitResponse(request);
    expect(limited.status()).toBe(429);
    await expectResponseHeaders(limited, "API 429");
    const afterProbe = await getDb().execute(sql`select key_hash,count,last_accepted_at,expires_at from auth_rate_limits order by key_hash`);
    expect(afterProbe.rows, "the isolated probe never mutates the main server's persistent buckets").toEqual(beforeProbe.rows);
    await seedSignInCode("buyer@example.com", "482913");
    const unrelated = await request.post("/api/auth/sign-in/email-otp", {
      headers: { origin: appOrigin }, data: { email: "buyer@example.com", otp: "482913" },
    });
    expect(unrelated.status(), "the header probe must leave unrelated sign-ins usable").toBe(200);
  });
});
