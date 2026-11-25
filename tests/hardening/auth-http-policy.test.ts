import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/auth/[...all]/route";
import { createAuth, getAuth, resetAuthForTests } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { resetApp } from "../helpers/db";

let origin = "http://localhost:3000";
function localLimits() {
  vi.stubEnv("E2E", "1");
  vi.stubEnv("E2E_AUTH_LIMITS", "on");
  resetAuthForTests();
}
function otp(headers: Record<string, string> = {}) {
  return POST(new Request(`${origin}/api/auth/sign-in/email-otp`, {
    method: "POST", headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify({ email: "policy@example.com", otp: "123456" }),
  }));
}
async function buckets(database = getDb()) {
  return (await database.execute(sql`select key_hash, count, extract(epoch from expires_at-last_accepted_at) as window from auth_rate_limits`)).rows;
}
function deployed() {
  origin = "https://app.example.com";
  const values = {
    VERCEL: "1", VERCEL_ENV: "preview", BETTER_AUTH_URL: origin,
    AUTH_RESEND_KEY: "fixture-key", EMAIL_FROM: "Realti <noreply@example.com>", SIGNUP_ALLOWLIST: "policy@example.com",
    MAIL_HASH_KEY: JSON.stringify({ active: "fixture", keys: { fixture: "11".repeat(32) } }),
    MAIL_UNSUBSCRIBE_KEY: JSON.stringify({ active: "fixture", keys: { fixture: "22".repeat(32) } }),
  };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
  resetAuthForTests();
}

describe("docs/specs/ci-hardening.md · RLT-30 HTTP policy and actual storage", () => {
  beforeEach(async () => {
    origin = "http://localhost:3000";
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL", undefined); vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("E2E", undefined); vi.stubEnv("E2E_AUTH_LIMITS", undefined);
    await resetApp(); resetAuthForTests();
  });
  afterEach(() => { vi.unstubAllEnvs(); resetAuthForTests(); });

  it("shares missing and untrusted addresses, ignoring arbitrary forwarded headers", async () => {
    localLimits();
    expect((await otp()).status).toBe(400);
    expect((await otp({ "x-forwarded-for": "192.0.2.1" })).status).toBe(400);
    expect((await otp({ "x-forwarded-for": "192.0.2.2", "x-vercel-forwarded-for": "192.0.2.3", "x-realti-test-ip": "untrusted" })).status).toBe(400);
    const denied = await otp({ "x-forwarded-for": "192.0.2.4" });
    expect(denied.status).toBe(429);
    const rows = await buckets();
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(Math.round(Number(rows[0].window))).toBe(60); // The OTP plugin's stricter 3/minute rule survives.
    expect(rows[0].key_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("permits independent synthetic clients only within guarded local E2E", async () => {
    localLimits();
    for (let n = 0; n < 3; n++) expect((await otp({ "x-realti-test-ip": "192.0.2.10" })).status).toBe(400);
    expect((await otp({ "x-realti-test-ip": "192.0.2.10" })).status).toBe(429);
    expect((await otp({ "x-realti-test-ip": "192.0.2.11" })).status).toBe(400);
    expect(await buckets()).toHaveLength(2);
  });

  it("normalizes mapped IPv4, canonical IPv6, and IPv6 /64 clients before storage", async () => {
    localLimits();
    for (const ip of ["192.0.2.20", "::ffff:192.0.2.20", "::ffff:c000:214"]) {
      expect((await otp({ "x-realti-test-ip": ip })).status).toBe(400);
    }
    expect((await otp({ "x-realti-test-ip": "192.0.2.20" })).status).toBe(429);
    for (const ip of ["2001:DB8:1::1", "2001:0db8:0001:0000:0000:0000:0000:0001", "2001:db8:1::abcd"]) {
      expect((await otp({ "x-realti-test-ip": ip })).status).toBe(400);
    }
    expect((await otp({ "x-realti-test-ip": "2001:db8:1::2" })).status).toBe(429);
    expect((await otp({ "x-realti-test-ip": "2001:db8:2::1" })).status).toBe(400);
    expect(await buckets()).toHaveLength(3);
  });

  it("ignores caller address headers outside the local E2E guard", async () => {
    vi.stubEnv("NODE_ENV", "production"); resetAuthForTests();
    for (let n = 1; n <= 3; n++) expect((await otp({ "x-realti-test-ip": `192.0.2.${n}`, "x-forwarded-for": `192.0.2.${n}`, "x-vercel-forwarded-for": `192.0.2.${n}` })).status).toBe(400);
    expect((await otp({ "x-realti-test-ip": "192.0.2.4" })).status).toBe(429);
    expect(await buckets()).toHaveLength(1);
  });

  it("trusts only Vercel's provider header and enables limits even under a development runtime", async () => {
    const database = getDb();
    deployed(); vi.stubEnv("NODE_ENV", "development");
    // Pass the fixture to an independent auth instance. The application getDb guard
    // correctly refuses injected databases under deployed configuration.
    const auth = createAuth(database);
    const send = (headers: Record<string, string>) => auth.handler(new Request(`${origin}/api/auth/sign-in/email-otp`, {
      method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify({ email: "policy@example.com", otp: "123456" }),
    }));
    for (let n = 1; n <= 3; n++) expect((await send({ "x-vercel-forwarded-for": "192.0.2.30", "x-forwarded-for": `192.0.2.${n}`, "x-realti-test-ip": `192.0.2.${n}` })).status).toBe(400);
    expect((await send({ "x-vercel-forwarded-for": "192.0.2.30", "x-forwarded-for": "192.0.2.99" })).status).toBe(429);
    expect((await send({ "x-vercel-forwarded-for": "192.0.2.31" })).status).toBe(400);
    expect(await buckets(database)).toHaveLength(2);
  });

  it.each(["on", "off"])("rejects a deployed local override (%s)", flag => {
    deployed(); vi.stubEnv("E2E", "1"); vi.stubEnv("E2E_AUTH_LIMITS", flag);
    expect(() => getAuth()).toThrow(/E2E/);
  });

  it("applies ten magic-link HTTP requests per hour without inheriting the three-attempt sign-in rule", async () => {
    localLimits();
    for (let n = 0; n < 10; n++) {
      const response = await POST(new Request(`${origin}/api/auth/sign-in/magic-link`, {
        method: "POST", headers: { origin, "content-type": "application/json", "x-realti-test-ip": "192.0.2.40" },
        body: JSON.stringify({ email: `magic-http-${n}@example.com` }),
      }));
      expect(response.status).toBe(200);
    }
    const denied = await POST(new Request(`${origin}/api/auth/sign-in/magic-link`, {
      method: "POST", headers: { origin, "content-type": "application/json", "x-realti-test-ip": "192.0.2.40" },
      body: JSON.stringify({ email: "magic-http-eleven@example.com" }),
    }));
    expect(denied.status).toBe(429);
    const body = await denied.json();
    expect(body.code).toBe("auth_rate");
    expect(body.retryAfter).toBeGreaterThan(3500);
    expect(denied.headers.get("Retry-After")).toBe(denied.headers.get("X-Retry-After"));
    const rows = await buckets();
    expect(rows).toHaveLength(1); expect(rows[0].count).toBe(10);
    expect(Math.round(Number(rows[0].window))).toBe(3600);
  });

  it("overrides magic-link verification to twenty attempts per ten minutes", async () => {
    localLimits();
    const request = () => GET(new Request(`${origin}/api/auth/magic-link/verify?token=invalid`, { headers: { "x-realti-test-ip": "192.0.2.50" } }));
    for (let n = 0; n < 20; n++) expect((await request()).status).toBe(302);
    const denied = await request();
    expect(denied.status).toBe(429);
    expect(denied.headers.get("content-type")).toContain("application/json");
    expect((await denied.json()).retryAfter).toBeGreaterThan(550);
    const rows = await buckets();
    expect(rows).toHaveLength(1); expect(rows[0].count).toBe(20);
    expect(Math.round(Number(rows[0].window))).toBe(600);
  });

  it("allows one hundred default endpoint requests per minute", async () => {
    localLimits();
    const request = () => GET(new Request(`${origin}/api/auth/get-session`, { headers: { "x-realti-test-ip": "192.0.2.60" } }));
    for (let n = 0; n < 100; n++) expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(429);
    const rows = await buckets();
    expect(rows).toHaveLength(1); expect(rows[0].count).toBe(100);
    expect(Math.round(Number(rows[0].window))).toBe(60);
  });
});
