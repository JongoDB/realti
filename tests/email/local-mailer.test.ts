import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/notifications.md and docs/specs/ci-hardening.md · RLT-28", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("refuses deployed missing-provider configuration before transport selection", async () => {
    vi.resetModules(); vi.stubEnv("AUTH_RESEND_KEY", ""); vi.stubEnv("VERCEL_ENV", "");
    const { getMailTransport } = await import("../../lib/email/mailer");
    expect(() => getMailTransport()).toThrow("AUTH_RESEND_KEY");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses explicitly injected memory mail and preserves envelope headers and HTML", async () => {
    vi.resetModules(); vi.stubEnv("AUTH_RESEND_KEY", ""); vi.stubEnv("VERCEL_ENV", undefined);
    const { getMailTransport, setMailerForTests } = await import("../../lib/email/mailer");
    const { MemoryMailer } = await import("../../lib/email/memory-mailer");
    const memory = new MemoryMailer(); setMailerForTests(memory);
    const mail = { to: "local@example.com", subject: "synthetic", text: "synthetic", html: "<p>synthetic</p>", headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, idempotencyKey: "synthetic-id" };
    try {
      expect(await getMailTransport().send(mail)).toMatchObject({ providerId: expect.any(String) });
      expect(memory.sent).toEqual([mail]);
      expect(fetch).not.toHaveBeenCalled();
    } finally { setMailerForTests(null); }
  });
});
