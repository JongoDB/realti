import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it } from "vitest";

const envURL = new URL("./env.mjs", import.meta.url).href;
const harnessURL = new URL("./dev-server.mjs", import.meta.url).href;
const tlsEnv = {
  E2E: "1", REALTI_SERVER: "local", E2E_NEXT: "start", E2E_NATIVE_TLS: "1",
  E2E_NATIVE_UPSTREAM_PORT: "55001", E2E_APP_PORT: "3340", E2E_DB_PORT: "54360",
};

function run(program: string, env: Record<string, string | undefined>, flags: string[] = []) {
  const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, ...env, NODE_ENV: "test" };
  Reflect.deleteProperty(childEnv, "NODE_ENV");
  const result = spawnSync(process.execPath, [...flags, "--input-type=module", "-e", program], {
    encoding: "utf8", timeout: 10000, env: childEnv,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function settings(env: Record<string, string | undefined> = {}) {
  return run(`
    try {
      const config = await import(${JSON.stringify(envURL)});
      console.log(JSON.stringify({
        appPort: config.appPort, serverPort: config.serverPort, appOrigin: config.appOrigin,
        listenOrigin: config.listenOrigin, queryCounterFile: config.queryCounterFile,
      }));
    } catch (error) { console.log(JSON.stringify({ error: error.message })); }
  `, env);
}

describe("docs/specs/native-apps.md — HTTPS native smoke harness", () => {
  it("keeps the public HTTPS origin and counter identity while moving Next to its HTTP upstream", () => {
    assert.deepEqual(settings(tlsEnv), {
      appPort: 3340, serverPort: 55001, appOrigin: "https://localhost:3340",
      listenOrigin: "http://127.0.0.1:55001",
      queryCounterFile: join(tmpdir(), "realti-query-counter-3340-54360.json"),
    });
  });

  it("preserves default and explicitly configured HTTP harness behavior without the TLS flag", () => {
    assert.deepEqual(settings(), {
      appPort: 3310, serverPort: 3310, appOrigin: "http://localhost:3310",
      listenOrigin: "http://127.0.0.1:3310",
      queryCounterFile: join(tmpdir(), "realti-query-counter-3310-54329.json"),
    });
    const config = settings({ E2E_APP_PORT: "3340", E2E_DB_PORT: "54360", E2E_NATIVE_UPSTREAM_PORT: "ignored" });
    assert.equal(config.serverPort, 3340);
    assert.equal(config.appOrigin, "http://localhost:3340");
    assert.equal(config.listenOrigin, "http://127.0.0.1:3340");
  });

  for (const upstream of ["55000", "55999"]) {
    it(`accepts upstream boundary ${upstream}`, () => {
      assert.equal(settings({ ...tlsEnv, E2E_NATIVE_UPSTREAM_PORT: upstream }).serverPort, Number(upstream));
    });
  }

  for (const change of [
    { E2E: undefined }, { E2E: "0" }, { REALTI_SERVER: undefined }, { REALTI_SERVER: "beta" },
    { REALTI_SERVER: "production" }, { E2E_NEXT: undefined }, { E2E_NEXT: "dev" },
    { VERCEL: "1" }, { VERCEL_ENV: "preview" }, { E2E_NATIVE_TLS: "true" },
  ]) {
    it(`refuses TLS outside its explicit local production harness: ${JSON.stringify(change)}`, () => {
      assert.match(settings({ ...tlsEnv, ...change }).error ?? "", /E2E_NATIVE_TLS/);
    });
  }

  for (const upstream of [undefined, "", "54999", "56000", "nope", "55001/path", "55000.5", "5.5e4"]) {
    it(`refuses invalid upstream ${JSON.stringify(upstream)}`, () => {
      assert.match(settings({ ...tlsEnv, E2E_NATIVE_UPSTREAM_PORT: upstream }).error ?? "", /E2E_NATIVE_UPSTREAM_PORT/);
    });
  }

  for (const change of [{ E2E_APP_PORT: "55001" }, { E2E_DB_PORT: "55001" }]) {
    it(`refuses an upstream colliding with an existing service: ${JSON.stringify(change)}`, () => {
      assert.match(settings({ ...tlsEnv, ...change }).error ?? "", /E2E_NATIVE_UPSTREAM_PORT/);
    });
  }

  for (const nativeTLS of [false, true]) {
    it(`starts Next on the ${nativeTLS ? "upstream" : "public"} port while preserving the canonical auth URL`, () => {
      // Replace process, filesystem and database boundaries before importing the real harness.
      // No build, listener, database or child Next process is started.
      const calls = run(`
        import { mock } from "node:test";
        import { EventEmitter } from "node:events";
        const calls = [];
        mock.module("node:child_process", { namedExports: { spawn(executable, args, options) {
          calls.push({ args, authURL: options.env.BETTER_AUTH_URL });
          const child = new EventEmitter();
          child.kill = () => {};
          if (args.includes("build")) queueMicrotask(() => child.emit("exit", 0));
          return child;
        } } });
        mock.module("node:fs/promises", { namedExports: { rm: async () => {} } });
        mock.module(${JSON.stringify(new URL("../helpers/db-snapshot.mjs", import.meta.url).href)}, {
          namedExports: { createTestDatabase: async () => ({}) },
        });
        mock.module(${JSON.stringify(new URL("../helpers/pglite-socket.mjs", import.meta.url).href)}, {
          namedExports: { FramedPGliteSocketServer: class { async start() {} async stop() {} } },
        });
        await import(${JSON.stringify(harnessURL)});
        console.log(JSON.stringify(calls));
      `, nativeTLS ? tlsEnv : { E2E_APP_PORT: "3340", E2E_DB_PORT: "54360", E2E_NEXT: "start" },
      ["--experimental-test-module-mocks"]);
      assert.deepEqual(calls, [
        { args: ["node_modules/next/dist/bin/next", "build"], authURL: nativeTLS ? "https://localhost:3340" : "http://localhost:3340" },
        { args: ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", nativeTLS ? "55001" : "3340"],
          authURL: nativeTLS ? "https://localhost:3340" : "http://localhost:3340" },
      ]);
    });
  }
});
