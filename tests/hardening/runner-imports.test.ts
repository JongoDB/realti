import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
const runnerEnv = {
  ...process.env,
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  E2E: undefined,
  E2E_AUTH_LIMITS: "on",
  E2E_APP_PORT: "3338",
  E2E_DB_PORT: "54358",
  AUTH_SECRET: "fixture-secret",
  AUTH_RESEND_KEY: "",
  EMAIL_FROM: "",
  SIGNUP_ALLOWLIST: "",
};

describe("docs/specs/ci-hardening.md · RLT-28 tools outside Next", () => {
  it("imports Playwright seed helpers and the DB module without a server-only alias", async () => {
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", 'Promise.all([import("./tests/ui/session.ts"), import("./lib/db/client.ts")]).then(() => console.log("imports ready"))'], { env: runnerEnv });
    expect(result.stdout).toContain("imports ready");
  });

  it("configures the production Playwright runner as guarded local E2E", async () => {
    const script = 'import("./playwright.config.ts").then(async () => { const m = await import("./lib/env-schema.ts"); const { parseEnv } = m.parseEnv ? m : m.default; if (!parseEnv(process.env).localE2E) throw new Error("E2E runner is unguarded"); console.log("runner ready"); })';
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", script], { env: runnerEnv });
    expect(result.stdout).toContain("runner ready");
  });

  it("clears shell mail credentials and allowlist before seeding", async () => {
    const script = 'import("./playwright.config.ts").then(() => { for (const name of ["AUTH_RESEND_KEY", "EMAIL_FROM", "SIGNUP_ALLOWLIST"]) { if (process.env[name] !== "") throw new Error(name + ": runner must clear inherited values"); } console.log("runner isolated"); })';
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", script], {
      env: { ...runnerEnv, AUTH_RESEND_KEY: "fixture-key", EMAIL_FROM: "private-sender-canary", SIGNUP_ALLOWLIST: "private-allowlist-canary" },
    });
    expect(result.stdout).toContain("runner isolated");
  });

});
