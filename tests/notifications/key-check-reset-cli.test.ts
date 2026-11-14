import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("docs/specs/notifications.md", () => {
  it("key-check recovery defaults to disconnected dry-run and requires an explicit URL to apply", () => {
    const invoke = (...args: string[]) => spawnSync(process.execPath, ["scripts/reset-notification-key-check.ts", ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "" } });
    const preview = invoke("--version", "v1");
    expect(preview.status).toBe(0);
    expect(JSON.parse(preview.stdout)).toEqual({ version: "v1", exists: null });
    const apply = invoke("--version", "v1", "--apply");
    expect(apply.status).not.toBe(0);
    expect(apply.stderr).toContain("--apply requires explicit DATABASE_URL");
    expect(apply.stdout).toBe("");
  });
});
