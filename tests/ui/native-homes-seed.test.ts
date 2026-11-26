import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const entry = new URL("./seed-native-smoke.ts", import.meta.url).href;
function guardedSeed(extra: Record<string, string | undefined>) {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
    E2E: "1", E2E_NEXT: "start", REALTI_SERVER: "local", REALTI_LOCAL_PORT: "3340",
    E2E_APP_PORT: "3340", E2E_DB_PORT: "54360", E2E_NATIVE_UPSTREAM_PORT: "55199",
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54360/postgres", ...extra,
  };
  Reflect.deleteProperty(env, "NODE_ENV");
  // Every case must refuse before opening even a local database or HTTP socket.
  const source = `import('node:net').then(({default: net}) => {
    net.Socket.prototype.connect = () => { throw new Error('network_before_fixture_guard'); };
    process.argv = ['node', 'seed-native-smoke.ts', '--apply', 'household', 'http://127.0.0.1:55000/source'];
    return import(${JSON.stringify(entry)});
  });`;
  return spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--eval", source], { cwd: root, env, encoding: "utf8" });
}

describe("docs/specs/native-apps.md · native photo seed guards", () => {
  it.each([undefined, "", "3340", "54360", "55000", "56000", "55001/path", "55001.5"])("refuses an unchecked or conflicting photo upstream %j before any network", value => {
    const result = guardedSeed({ E2E_NATIVE_UPSTREAM_PORT: value });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Native smoke photo upstream must be a distinct port in 55000–55999");
    expect(result.stderr).not.toContain("network_before_fixture_guard");
  });
  it.each([{ E2E: undefined }, { VERCEL: "1" }, { VERCEL_ENV: "preview" }])("refuses non-E2E and deployed photo seeding before any network: %j", extra => {
    const result = guardedSeed(extra);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Native smoke photo fixtures require local E2E");
    expect(result.stderr).not.toContain("network_before_fixture_guard");
  });
});
