import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
// Preserve the real Client constructor/target parsing. Replace only its network
// boundary with a disposable PGlite fixture, and prohibit sockets in the child.
const preload = `
  import { Socket } from 'node:net';
  import pg from ${JSON.stringify(pathToFileURL(require.resolve("pg")).href)};
  import { createTestDatabase } from ${JSON.stringify(new URL("../helpers/db-snapshot.mjs", import.meta.url).href)};
  Socket.prototype.connect = function () { throw new Error('unexpected_test_network_request'); };
  pg.Client.prototype.connect = async function () {
    if (!process.argv.includes('--version')) throw new Error('unexpected_preview_connection');
    this.fixture = await createTestDatabase();
    await this.fixture.query("insert into notification_runtime (id,hash_key_checks) values (1,$1)", [{ v1: 'PRIVATE_CHECK_CANARY' }]);
  };
  pg.Client.prototype.query = function (sql, params) { return this.fixture.query(sql, params); };
  pg.Client.prototype.end = async function () { await this.fixture.close(); };
`;
const invoke = (args: string[], databaseUrl = "") => spawnSync(process.execPath,
  ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, "scripts/reset-notification-key-check.ts", ...args],
  { encoding: "utf8", env: localNodeEnv({ NODE_ENV: "test", DATABASE_URL: databaseUrl }) });
const projection = (stdout: string) => JSON.parse(stdout.trim().split("\n").at(-1)!);

describe("docs/specs/notifications.md", () => {
  it("key-check recovery defaults to disconnected dry-run and requires an explicit URL to apply", () => {
    const preview = invoke(["--version", "v1"]);
    expect(preview.status).toBe(0);
    expect(projection(preview.stdout)).toEqual({ version: "v1", exists: null, dryRun: true });
    expect(preview.stdout).toContain("Target host: <not set>; database: <not set>");
    const apply = invoke(["--version", "v1", "--apply"]);
    expect(apply.status).not.toBe(0);
    expect(apply.stderr).toContain("--apply requires explicit DATABASE_URL");
    expect(apply.stdout).toBe("");
  });

  it.each(["", "postgresql://fixture:fixture@local.invalid/fixture"])("labels a no-version preview as dry-run without connecting (URL=%s)", url => {
    const preview = invoke([], url);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain("DRY RUN: no connection or writes");
    expect(preview.stdout).toContain('"dryRun":true');
    expect(projection(preview.stdout)).toEqual({ dryRun: true });
  });

  it.each([false, true])("prints effective target and safe projection with apply=%s", apply => {
    const result = invoke(["--version", "v1", ...(apply ? ["--apply"] : [])],
      "postgresql://USERNAME_CANARY:PASSWORD_CANARY@ignored.invalid/effective_db?host=effective.invalid&database=ignored_db");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Target host: "effective.invalid"; database: "effective_db"');
    expect(projection(result.stdout)).toEqual({ version: "v1", exists: true, ...(apply ? { reset: true } : { dryRun: true }) });
    expect(result.stdout + result.stderr).not.toMatch(/USERNAME_CANARY|PASSWORD_CANARY|PRIVATE_CHECK_CANARY|postgresql:\/\/|ignored\.invalid|ignored_db/);
  });

  it("prints the effective socket target without opening a real socket", () => {
    const result = invoke(["--version", "v1"], "postgresql://USERNAME_CANARY:PASSWORD_CANARY@ignored.invalid/socket_fixture?host=%2Flocal-fixture&database=ignored_db");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Target host: "/local-fixture"; database: "socket_fixture"');
    expect(projection(result.stdout)).toEqual({ version: "v1", exists: true, dryRun: true });
    expect(result.stdout + result.stderr).not.toMatch(/USERNAME_CANARY|PASSWORD_CANARY|PRIVATE_CHECK_CANARY/);
  });

  it("requires a version to apply even with an explicit synthetic URL", () => {
    const result = invoke(["--apply"], "postgresql://fixture:fixture@local.invalid/fixture");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--apply requires --version");
    expect(result.stdout).toBe("");
  });

  it("does not expose credentials when target parsing fails", () => {
    const result = invoke(["--version", "v1"], "postgresql://USERNAME_CANARY:PASSWORD_CANARY@[INVALID/db");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("DATABASE_URL must be a valid PostgreSQL connection string");
    expect(result.stdout + result.stderr).not.toMatch(/USERNAME_CANARY|PASSWORD_CANARY|postgresql:\/\//);
  });
});
