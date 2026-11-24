import { localNodeEnv } from "../tests/helpers/local-node-env.mjs";
import { execFileSync, spawn } from "node:child_process";

// The fake collector binds only loopback. lsof avoids another worktree's service;
// bind failure still fails the proof if another process wins the race afterwards.
let port;
for (let candidate = 55000; candidate <= 55999; candidate++) {
  try { execFileSync("lsof", ["-nP", `-iTCP:${candidate}`, "-sTCP:LISTEN"], { stdio: "ignore" }); }
  catch (error) {
    if (error.status !== 1) throw error;
    port = candidate; break;
  }
}
if (!port) throw new Error("RLT-106: no free local fake-ingest port");
const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "ci-hardening-observability.spec.ts"], {
  stdio: "inherit",
  env: localNodeEnv({ ...process.env, E2E_APP_PORT: process.env.E2E_APP_PORT ?? "3338", E2E_DB_PORT: process.env.E2E_DB_PORT ?? "54358", E2E_NEXT: "start", NODE_ENV: "production", E2E_AUTH_LIMITS: "on", E2E_OBSERVABILITY_PROOF: "1", E2E_OBSERVABILITY: "1", E2E_INGEST_PORT: String(port) }),
});
child.on("error", error => { console.error(error); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
