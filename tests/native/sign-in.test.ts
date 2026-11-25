import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "../../app/api/native/sign-in/email/route";
import AppSignIn from "../../app/app/sign-in/page";
import { deviceLabel } from "../../lib/account/device-label";
import { getAuth, requestMagicLink } from "../../lib/auth";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { signInCodeError } from "../../lib/native/sign-in-errors";
import { nativeApi } from "../../lib/version";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";
describe("docs/specs/native-apps.md", () => {
  let mailer: MemoryMailer;
  beforeEach(async () => { ({ mailer } = await resetApp()); });
  it("names the native session and passkey before checking browser markers", () => {
    expect(deviceLabel("Mozilla/5.0 iPhone Safari/1 Version/1 RealtiApp/0.2.0 (1)")).toBe("Realti app on iPhone");
    expect(nativeApi).toBe(1);
  });
  it("shares the pure email code error mapping", () => {
    expect(["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS", "OTHER"].map(signInCodeError)).toEqual(["code_invalid", "code_expired", "code_expired", null]);
    expect(["auth_rate", "email_rate", "limit_unavailable"].map(signInCodeError)).toEqual(["auth_rate", "email_rate", "limit_unavailable"]);
  });
  it("emails app links with the same code, allowlist and cap", async () => {
    const send = (email: string) => POST(new Request(`${origin}/api/native/sign-in/email`, { method: "POST", headers: { "X-Realti-App": "0.2.0/1", "content-type": "application/json", "x-forwarded-host": "evil.example" }, body: JSON.stringify({ email }) }));
    expect(await (await send("bad")).json()).toEqual({ ok: false, code: "validation" });
    process.env.SIGNUP_ALLOWLIST = "bea@example.com";
    expect(await (await send("pat@example.com")).json()).toEqual({ ok: false, code: "no_access" });
    for (let i = 0; i < 5; i++) expect(await (await send("BEA@example.com")).json()).toEqual({ ok: true, code: "check_email" });
    const capped = await send("BEA@example.com");
    expect(capped.status).toBe(429);
    expect(await capped.json()).toMatchObject({ ok: false, code: "email_rate", retryAfter: expect.any(Number) });
    expect(mailer.sent).toHaveLength(5);
    const link = new URL(mailer.sent[0]!.text.match(/https?:\/\/\S+/)![0]);
    expect(link.origin).toBe(origin);
    expect(link.pathname).toBe("/app/sign-in");
    expect([...link.searchParams.keys()]).toEqual(["token"]);
    expect(mailer.sent[0]!.text).toMatch(/Or enter this code: \d{6}/);
    const verified = await getAuth().handler(new Request(`${origin}/api/auth/magic-link/verify?${new URLSearchParams({ token: link.searchParams.get("token")!, errorCallbackURL: "/api/native/sign-in/link-error" })}`, { headers: { "expo-origin": "realti://" } }));
    expect(verified.status).toBe(200);
    expect(verified.headers.get("location")).toBeNull();
    expect(verified.headers.getSetCookie().join()).toContain("session_token=");
    const used = await getAuth().handler(new Request(`${origin}/api/auth/magic-link/verify?${new URLSearchParams({ token: link.searchParams.get("token")!, errorCallbackURL: "/api/native/sign-in/link-error" })}`));
    expect(used.headers.get("location")).toBe(`${origin}/api/native/sign-in/link-error?error=INVALID_TOKEN`);
  });
  it("builds browser links from the token, accepted callbacks and configured origin only", async () => {
    await deliverMagicLink({ email: "bea@example.com", token: "safe-token", url: "https://evil.example/?cookie=secret", callbackURL: "realti://bad", errorCallbackURL: "realti://bad" });
    expect(mailer.sent[0]!.text).toContain(`${origin}/api/auth/magic-link/verify?token=safe-token&callbackURL=%2F`);
    expect(mailer.sent[0]!.text).not.toMatch(/evil|realti:\/\/|cookie=/);
    await requestMagicLink({ email: "pat@example.com", origin, callbackUrl: "/account", errorToLogin: true });
    expect(mailer.sent[1]!.text).toContain("callbackURL=%2Faccount&errorCallbackURL=");
  });
  it("shows the browser fallback without a custom-scheme token link", async () => {
    const html = renderToStaticMarkup(await AppSignIn({ searchParams: Promise.resolve({ token: "test-token" }) }));
    expect(html).toContain("Finish signing in in the app");
    expect(html).toContain("Open Realti on your iPhone and type the 6-digit code from this email.");
    expect(html).toContain("Sign in on this browser instead");
    expect(html).toContain("token=test-token&amp;callbackURL=%2F&amp;errorCallbackURL=%2Flogin");
    expect(html).not.toContain("realti://");
  });
});
