import { Resend } from "resend";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createResendMailer } from "../../lib/email/resend-mailer";

describe("docs/specs/notifications.md", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  it("projects provider errors without leaking the SDK's development-only raw error log", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const output: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => { output.push(args); });
    const providerCanary = "PRIVATE-MAIL-CANARY person@example.com https://example.com/token?secret=123";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ name: "validation_error", message: providerCanary }), { status: 422, headers: { "content-type": "application/json", "retry-after": "4" } }));
    // An unusable local SDK instance exercises its real parsing and logging with
    // fake fetch. No AUTH_RESEND_KEY is provided and no network is permitted.
    const client = new Resend("fake-transport-only-no-provider-credential");
    const mailer = createResendMailer({ client, from: "Realti <sender@example.com>" });
    await expect(mailer.send({ to: "recipient@example.com", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "schema", message: "schema", retryAfterMs: 4000 });
    expect(JSON.stringify(output)).not.toContain(providerCanary);
  });
  it("forwards HTML, unsubscribe headers, reply-to and idempotency, retaining only the provider receipt", async () => {
    let body: Record<string, unknown> | undefined; let key: string | null = null;
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)); key = new Headers(init?.headers).get("Idempotency-Key");
      return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const client = new Resend("fake-transport-only-no-provider-credential");
    const mailer = createResendMailer({ client, from: "Realti <sender@example.com>" });
    const receipt = await mailer.send({ to: "recipient@example.com", subject: "synthetic", text: "synthetic", html: "<p>synthetic</p>", replyTo: "support@example.com", idempotencyKey: "envelope-uuid", headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
    expect(receipt).toEqual({ providerId: "11111111-1111-4111-8111-111111111111" });
    expect(body).toMatchObject({ html: "<p>synthetic</p>", reply_to: "support@example.com", headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
    expect(key).toBe("envelope-uuid");
  });
});
