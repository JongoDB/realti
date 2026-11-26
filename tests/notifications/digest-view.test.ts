import { afterEach, describe, expect, it, vi } from "vitest";
import type { DigestFooterRuntime } from "../../lib/notifications/footer";

const runtime: DigestFooterRuntime = { senderOrigin: "https://realti.example", projectId: "prj_digest_view", generation: 1,
  digestFooterReady: true, captureProtocol: 1 };

describe("docs/specs/notifications.md — personal digest health", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("uses selected production's shared state on Preview despite hostile local flags, keys, origin and footer", async () => {
    const { digestDeliveryHealth } = await import("../../lib/notifications/digest-view");
    vi.stubEnv("VERCEL_ENV", "preview"); vi.stubEnv("NOTIFY_SEND_ENABLED", "false");
    vi.stubEnv("BETTER_AUTH_URL", "https://hostile-preview.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_wrong");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", undefined); vi.stubEnv("AUTH_RESEND_KEY", undefined);
    expect(digestDeliveryHealth("available", runtime)).toBe("available");
    expect(digestDeliveryHealth("delayed", runtime)).toBe("delayed");
    expect(digestDeliveryHealth("unavailable", runtime)).toBe("unavailable");
    expect(digestDeliveryHealth("available", { ...runtime, digestFooterReady: false })).toBe("unavailable");
  });
  it("keeps the digest unavailable without active capture or a shared selected identity", async () => {
    const { digestDeliveryHealth } = await import("../../lib/notifications/digest-view");
    vi.stubEnv("VERCEL_ENV", "preview");
    for (const value of [null, { ...runtime, captureProtocol: null }, { ...runtime, senderOrigin: null }, { ...runtime, projectId: null }])
      expect(digestDeliveryHealth("available", value)).toBe("unavailable");
  });
  it("adds actual production footer and identity gates while retaining the base service result", async () => {
    const { digestDeliveryHealth } = await import("../../lib/notifications/digest-view");
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", runtime.senderOrigin!);
    vi.stubEnv("VERCEL_PROJECT_ID", runtime.projectId!); vi.stubEnv("NOTIFY_POSTAL_ADDRESS", undefined);
    expect(digestDeliveryHealth("available", runtime)).toBe("unavailable");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Fixture business, 123 Test Ave, Test City PA 19101");
    expect(digestDeliveryHealth("available", { ...runtime, digestFooterReady: false })).toBe("available");
    expect(digestDeliveryHealth("delayed", runtime)).toBe("delayed");
    expect(digestDeliveryHealth("unavailable", runtime)).toBe("unavailable");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "Fixture\ninvalid address");
    expect(digestDeliveryHealth("available", runtime)).toBe("unavailable");
  });
});
