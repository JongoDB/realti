import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth, requestMagicLink, resetAuthForTests } from "../../lib/auth";
import { GET, POST } from "../../app/api/auth/[...all]/route";
import { signInAction } from "../../app/login/actions";
import { getDb } from "../../lib/db/client";
import { mailAttempts, verification } from "../../lib/db/schema";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";
const headers = new Headers({ origin });
let address = 0;
function http(path: string, body: Record<string, unknown>) {
  return POST(new Request(`${origin}/api/auth${path}`, {
    method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-for": `192.0.2.${++address}` }, body: JSON.stringify(body),
  }));
}

describe("docs/specs/ci-hardening.md · RLT-30 shared auth before-hook", () => {
  beforeEach(async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("E2E", undefined);
    vi.stubEnv("E2E_AUTH_LIMITS", undefined);
    await resetApp();
    resetAuthForTests();
  });
  afterEach(() => { vi.unstubAllEnvs(); resetAuthForTests(); });

  // Removing either transport's shared hook would allow request eleven to create a token.
  it.each(["HTTP", "direct"])("counts failed sends across transports and refuses %s before token creation", async transport => {
    const { mailer } = await resetApp();
    const email = `${transport.toLowerCase()}-requests@example.com`;
    for (let n = 0; n < 10; n++) {
      mailer.failNext = true;
      const body = { email: n % 2 ? email.toUpperCase() : email, callbackURL: "/" };
      if (n % 2) expect((await http("/sign-in/magic-link", body)).status).toBe(200);
      else await getAuth().api.signInMagicLink({ body, headers });
    }
    const before = await getDb().select().from(verification);
    if (transport === "HTTP") {
      const response = await http("/sign-in/magic-link", { email, callbackURL: "/" });
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ code: "auth_rate", retryAfter: expect.any(Number) });
      expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    } else {
      await expect(getAuth().api.signInMagicLink({ body: { email, callbackURL: "/" }, headers }))
        .rejects.toMatchObject({ statusCode: 429, body: { code: "auth_rate", retryAfter: expect.any(Number) } });
    }
    expect(await getDb().select().from(verification)).toHaveLength(before.length);
    expect(mailer.sent).toHaveLength(0);
  });

  // Removing the email-otp hook leaves INVALID_OTP on request eleven instead of auth_rate.
  it.each(["HTTP", "direct"])("shares the ten code-request budget and refuses %s before verification", async transport => {
    const email = `${transport.toLowerCase()}-codes@example.com`;
    for (let n = 0; n < 10; n++) {
      const body = { email: n % 2 ? email.toUpperCase() : email, otp: "123456" };
      if (n % 2) expect((await http("/sign-in/email-otp", body)).status).toBe(400);
      else await expect(getAuth().api.signInEmailOTP({ body, headers })).rejects.toMatchObject({ body: { code: "INVALID_OTP" } });
    }
    if (transport === "HTTP") {
      const response = await http("/sign-in/email-otp", { email, otp: "123456" });
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ code: "auth_rate", retryAfter: expect.any(Number) });
    } else {
      await expect(getAuth().api.signInEmailOTP({ body: { email, otp: "123456" }, headers }))
        .rejects.toMatchObject({ statusCode: 429, body: { code: "auth_rate", retryAfter: expect.any(Number) } });
    }
  });

  it("keeps capped delivery silent through HTTP and the login action, without reserving mail or replacing its code", async () => {
    const { mailer } = await resetApp();
    const email = "delivery-feedback@example.com";
    for (let n = 0; n < 5; n++) await requestMagicLink({ email, origin });
    const before = await getDb().select().from(verification);
    const attempts = await getDb().select().from(mailAttempts);
    const response = await http("/sign-in/magic-link", { email });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: true });
    const form = new FormData();
    form.set("email", "  DELIVERY-feedback@example.com  ");
    expect(await signInAction(null, form)).toEqual({ ok: true, email: "delivery-feedback@example.com" });
    expect(mailer.sent).toHaveLength(5);
    expect(await getDb().select().from(mailAttempts)).toHaveLength(attempts.length);
    expect(await getDb().select().from(verification)).toHaveLength(before.length + 2); // Links may be created; no new OTP replaces the latest delivered code.
  });

  it.each([false, true])("fails closed with safe feedback when %s outer HTTP storage is unavailable", async outer => {
    if (outer) { vi.stubEnv("E2E", "1"); vi.stubEnv("E2E_AUTH_LIMITS", "on"); resetAuthForTests(); }
    const spy = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(new Error("private-storage-cause@example.com"));
    try {
      const response = await http("/sign-in/magic-link", { email: "storage@example.com" });
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toMatchObject({ code: "limit_unavailable" });
      expect(JSON.stringify(body)).not.toContain("private-storage-cause");
      expect(await getDb().select().from(verification)).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });

  it("retains the operational cause on direct hook errors without putting it in the serialized body", async () => {
    const cause = new Error("private-storage-cause@example.com");
    const spy = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(cause);
    try {
      const error = await getAuth().api.signInMagicLink({ body: { email: "direct-storage@example.com" }, headers })
        .then(() => null, (error: unknown) => error);
      expect(error).toMatchObject({ statusCode: 503, body: { code: "limit_unavailable" }, cause: { cause } });
      expect(JSON.stringify((error as { body: unknown }).body)).not.toContain("private-storage-cause");
    } finally { spy.mockRestore(); }
  });

  it("uses safe HTML only for a verification document denial and leaves its link token reusable", async () => {
    vi.stubEnv("E2E", "1"); vi.stubEnv("E2E_AUTH_LIMITS", "on"); resetAuthForTests();
    const { mailer } = await resetApp();
    await requestMagicLink({ email: "html@example.com", origin });
    const link = new URL(mailer.sent[0]!.text.match(/https?:\/\/\S+/)![0]);
    for (let n = 0; n < 20; n++) {
      await GET(new Request(`${origin}/api/auth/magic-link/verify?token=invalid`, { headers: { "x-realti-test-ip": "192.0.2.200" } }));
    }
    const denied = await GET(new Request(link, { headers: { accept: "text/html", "x-realti-test-ip": "192.0.2.200" } }));
    expect(denied.status).toBe(429);
    expect(denied.headers.get("content-type")).toContain("text/html");
    const html = await denied.text();
    expect(html).toContain("Back to sign in");
    expect(html).not.toContain(link.searchParams.get("token"));
    const allowed = await GET(new Request(link, { headers: { "x-realti-test-ip": "192.0.2.201" } }));
    expect(allowed.status).toBe(302);
    expect(allowed.headers.get("set-cookie")).toContain("session_token=");
  });
});
