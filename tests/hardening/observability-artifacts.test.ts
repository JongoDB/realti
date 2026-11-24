import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106: the actual artifact gate refuses a normal bundle carrying the loopback DSN patch", () => {
    const scratch = mkdtempSync(join(tmpdir(), "rlt106-artifacts-"));
    try {
      mkdirSync(join(scratch, ".next/server"), { recursive: true });
      writeFileSync(join(scratch, ".next/BUILD_ID"), "synthetic");
      writeFileSync(join(scratch, ".next/server/synthetic.js"), 'const dsn = "http://synthetic@127.0.0.1:55106/1";');
      const checked = spawnSync(process.execPath, ["--test", resolve("tests/hardening/query-production-build.test.mjs")], { cwd: scratch, env: localNodeEnv(), encoding: "utf8" });
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      expect(checked.stdout).toContain("synthetic.js");
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  });
});
