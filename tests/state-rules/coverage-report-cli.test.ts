import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
const require = createRequire(import.meta.url);
const noSockets = `import { Socket } from 'node:net'; import pg from ${JSON.stringify(pathToFileURL(require.resolve("pg")).href)}; Socket.prototype.connect=function(){throw Error('PRIVATE_NETWORK_CANARY')}; pg.Client.prototype.connect=async function(){throw Error('PRIVATE_DATABASE_DIAGNOSTIC')}; pg.Client.prototype.end=async function(){};`;
const invoke = (args: string[], url = "") => spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(noSockets)}`, "--import", "tsx", "scripts/state-rules/coverage-report.ts", ...args], { encoding: "utf8", env: localNodeEnv({ ...process.env, NODE_ENV: "test", FORCE_COLOR: undefined, NO_COLOR: undefined, DATABASE_URL: url }) });
describe("docs/specs/state-pa.md — explicit owner-only coverage report connection", () => {
  it.each(["", "postgresql://PRIVATE_USER:PRIVATE_PASSWORD@private.invalid/PRIVATE_DATABASE"])("defaults offline and not measured, even with DATABASE_URL (%s)", url => {
    const result = invoke([], url); expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ measured: false, complete: false, readiness: "pending", reason: "not_measured" });
    expect(result.stdout + result.stderr).not.toMatch(/PRIVATE_|postgresql:/);
  });
  it("requires --read-db and an explicit URL; rejects unrecognized flags without connecting", () => {
    for (const args of [["--read-db"], ["--apply"], ["--read-db", "--apply"]]) {
      const result = invoke(args); expect(result.status).toBe(1); expect(result.stdout).toBe("");
      expect(result.stderr).toBe("coverage_report_failed: explicit --read-db and DATABASE_URL required; use --help\n");
    }
  });
  it("keeps connection diagnostics and credentials out of failed output", () => {
    const result = invoke(["--read-db"], "postgresql://PRIVATE_USER:PRIVATE_PASSWORD@localhost:1/PRIVATE_DATABASE");
    expect(result.status).toBe(1); expect(result.stdout).toBe("");
    expect(result.stderr).toBe("coverage_report_failed: database_read_failed\n");
  });
});
