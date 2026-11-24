import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { scriptFailed } from "../../scripts/state-pack-script";

describe("docs/specs/state-rules.md: owner import diagnostics", () => {
  it("a rejected CLI dry-run explains why the pack cannot be imported", () => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/import-state-pack.ts",
        "tests/fixtures/state-packs/TX/1.json",
      ],
      { encoding: "utf8", env: localNodeEnv({ ...process.env, DATABASE_URL: "" }) },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "Fixture-only/synthetic packs cannot be imported",
    );
  });
  it("database errors remain redacted", () => {
    const before = process.exitCode;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      scriptFailed(new Error("password=never-print-driver-details"));
      expect(error.mock.calls.flat().join(" ")).not.toContain(
        "never-print-driver-details",
      );
    } finally {
      process.exitCode = before;
      error.mockRestore();
    }
  });
});
