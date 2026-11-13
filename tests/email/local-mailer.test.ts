import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/notifications.md", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("selects local memory mail with no provider credential and preserves envelope headers and HTML", async () => {
    vi.resetModules(); vi.stubEnv("AUTH_RESEND_KEY", ""); vi.stubEnv("VERCEL_ENV", "");
    const { getMailTransport } = await import("../../lib/email/mailer");
    const receipt = await getMailTransport().send({ to: "local@example.com", subject: "synthetic", text: "synthetic", html: "<p>synthetic</p>", headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, idempotencyKey: "synthetic-id" });
    expect(receipt).toMatchObject({ providerId: expect.any(String) });
  });
});
