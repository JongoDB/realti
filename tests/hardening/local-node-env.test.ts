import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

describe("docs/specs/ci-hardening.md · RLT-31 / RLT-152 child environment", () => {
  it("removes the system-CA variable from the actual child while preserving the parent and local overrides", async () => {
    vi.stubEnv("NODE_USE_SYSTEM_CA", "1");
    vi.stubEnv("LOCAL_NODE_FIXTURE", "parent");
    try {
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
        import "node:tls";
        console.log(JSON.stringify({ hasSystemCA: Object.hasOwn(process.env, "NODE_USE_SYSTEM_CA"), fixture: process.env.LOCAL_NODE_FIXTURE }));
      `], { env: { ...process.env, ...localNodeEnv({ LOCAL_NODE_FIXTURE: "retained" }) }, timeout: 5000 });
      expect(JSON.parse(stdout)).toEqual({ hasSystemCA: false, fixture: "retained" });
      expect(process.env.NODE_USE_SYSTEM_CA).toBe("1");
      expect(process.env.LOCAL_NODE_FIXTURE).toBe("parent");
    } finally { vi.unstubAllEnvs(); }
  });
});
