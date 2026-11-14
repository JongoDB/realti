import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "../../middleware";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("docs/specs/native-apps.md", () => {
  it("leaves build fields empty when no version or commit was injected", async () => {
    vi.stubEnv("REALTI_VERSION", undefined);
    vi.stubEnv("REALTI_COMMIT", undefined);
    vi.resetModules();
    const { GET } = await import("../../app/api/version/route");
    expect(await (await GET()).json()).toEqual({ appVersion: "", appCommit: "", nativeApi: 0, minAppBuild: 0 });
  });

  it.each(["abc1234", ""])("returns exactly four version fields without a session, with commit %j and no caching", async (commit) => {
    vi.stubEnv("REALTI_VERSION", "0.2.0");
    vi.stubEnv("REALTI_COMMIT", commit);
    vi.resetModules();
    const { GET } = await import("../../app/api/version/route");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ appVersion: "0.2.0", appCommit: commit, nativeApi: 0, minAppBuild: 0 });
    const allowed = middleware(new NextRequest("http://localhost:3000/api/version"));
    expect(allowed.headers.get("location")).toBeNull();
    expect(allowed.headers.get("x-middleware-next")).toBe("1");
  });
});
