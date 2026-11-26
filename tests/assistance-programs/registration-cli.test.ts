import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

const require = createRequire(import.meta.url);
const script = "scripts/register-assistance-sources.ts";
const databaseUrl = "postgresql://USERNAME_CANARY:PASSWORD_CANARY@driver-target.invalid/PRIVATE_DATABASE";
const canary = `RAW_DRIVER_CANARY ${databaseUrl}`;
// Keep the actual argument parser, catalog reader and pg URL parser. Only
// external boundaries are replaced in this isolated child; no SQL is run.
const preload = `
  import { Socket } from 'node:net';
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  import pg from ${JSON.stringify(pathToFileURL(require.resolve("pg")).href)};
  Socket.prototype.connect = function () { throw new Error('UNEXPECTED_NETWORK_BOUNDARY'); };
  globalThis.fetch = async function () { throw new Error('UNEXPECTED_PROVIDER_BOUNDARY'); };
  pg.Client.prototype.connect = async function () {
    process.stdout.write('TEST_CONNECTION_BOUNDARY\\n');
    throw new Error(${JSON.stringify(canary)});
  };
  if (process.env.ASSISTANCE_TEST_BAD_CATALOG === '1') {
    const readFileSync = fs.readFileSync;
    fs.readFileSync = function (path, ...args) {
      if (String(path).endsWith('/data/assistance-programs/PA.json')) {
        return ${JSON.stringify('{"PRIVATE_CATALOG_CANARY":true}')};
      }
      return readFileSync.call(this, path, ...args);
    };
    syncBuiltinESMExports();
  }
`;
const invoke = (args: string[], url = "", badCatalog = false) => spawnSync(process.execPath,
  ["--conditions=react-server", "--import", "tsx", "--import", `data:text/javascript,${encodeURIComponent(preload)}`, script, ...args],
  { encoding: "utf8", env: localNodeEnv({ ...process.env, NODE_ENV: undefined, DATABASE_URL: url,
    ASSISTANCE_TEST_BAD_CATALOG: badCatalog ? "1" : undefined }) as NodeJS.ProcessEnv });
const privateOutput = /USERNAME_CANARY|PASSWORD_CANARY|PRIVATE_DATABASE|RAW_DRIVER_CANARY|PRIVATE_CATALOG_CANARY|driver-target\.invalid|postgresql:\/\//;
const usage = "Usage: register-assistance-sources.ts --state USPS [--apply]";

describe("docs/specs/cash-to-close.md — safe assistance registration CLI errors", () => {
  it.each([[], ["--state"], ["--state", "--apply"], ["--state", "PA", "PRIVATE_ARGUMENT_CANARY"]].map(args => ({ args })))("prints specific usage without echoing invalid arguments: $args", ({ args }) => {
    const result = invoke(args, databaseUrl);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(usage);
    expect(result.stdout).toBe("");
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
    expect(result.stderr).not.toContain("PRIVATE_ARGUMENT_CANARY");
  });

  it("requires an explicit DATABASE_URL to apply without connecting", () => {
    const result = invoke(["--state", "PA", "--apply"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--apply requires an explicit DATABASE_URL; no .env is loaded");
    expect(result.stdout).toBe("");
  });

  it.each(["postgresql://USERNAME_CANARY:PASSWORD_CANARY@[INVALID/PRIVATE_DATABASE", "https://USERNAME_CANARY:PASSWORD_CANARY@driver-target.invalid/PRIVATE_DATABASE"])("rejects invalid database configuration safely: %s", url => {
    const result = invoke(["--state", "PA", "--apply"], url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("DATABASE_URL must be a valid PostgreSQL connection string");
    expect(result.stdout).toBe("");
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
  });

  it("explains an absent catalog without opening a connection", () => {
    const result = invoke(["--state", "ZZ"], databaseUrl);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Assistance catalog: Not on file. Review --state and the catalog files.");
    expect(result.stdout).toBe("");
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
  });

  it("reports a malformed catalog without exposing its contents or parser details", () => {
    const result = invoke(["--state", "PA"], databaseUrl, true);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Assistance catalog could not be read. Review the catalog file locally.");
    expect(result.stdout).toBe("");
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
  });

  it.each(["", databaseUrl])("keeps default dry-run offline even with a configured target: %s", url => {
    const result = invoke(["--state", "PA"], url);
    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout.trim());
    expect(output).toMatchObject({ mode: "dry-run", state: "PA", release: 1, pending: 8 });
    expect(output.sources).toHaveLength(8);
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
    expect(result.stdout).not.toContain("TEST_CONNECTION_BOUNDARY");
  });

  it("uses a fixed fallback for a driver exception and never prints its message, stack or URL", () => {
    const result = invoke(["--state", "PA", "--apply"], databaseUrl);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("TEST_CONNECTION_BOUNDARY\n");
    expect(result.stderr).toContain("Assistance source setup failed. Review the target and input locally; database errors and credentials are not logged.");
    expect(result.stdout + result.stderr).not.toMatch(privateOutput);
    expect(result.stderr).not.toContain("UNEXPECTED_NETWORK_BOUNDARY");
  });
});
