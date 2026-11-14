import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/notifications.md", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("preserves missing-provider-key failures instead of silently reporting local delivery", async () => {
    vi.resetModules(); vi.stubEnv("AUTH_RESEND_KEY", ""); vi.stubEnv("VERCEL_ENV", "");
    const { getMailTransport } = await import("../../lib/email/mailer");
    await expect(getMailTransport().send({ to: "local@example.com", subject: "synthetic", text: "synthetic" })).rejects.toMatchObject({ code: "configuration", source: "local" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses explicitly injected memory mail and preserves envelope headers and HTML", async () => {
    vi.resetModules(); vi.stubEnv("AUTH_RESEND_KEY", ""); vi.stubEnv("VERCEL_ENV", "");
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
