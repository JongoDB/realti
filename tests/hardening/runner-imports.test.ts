import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";

// docs/specs/ci-hardening.md · RLT-152: simulate the agent parent environment.
vi.stubEnv("NODE_USE_SYSTEM_CA", "1");
afterAll(() => vi.unstubAllEnvs());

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

describe("docs/specs/ci-hardening.md · RLT-28 / RLT-152 tools outside Next", () => {
  it("imports Playwright seed helpers and the DB module without a server-only alias", async () => {
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", 'Promise.all([import("./tests/ui/session.ts"), import("./lib/db/client.ts")]).then(() => console.log("imports ready"))'], { env: localNodeEnv(runnerEnv) });
    expect(result.stdout).toContain("imports ready");
  });

  it("configures the production Playwright runner as guarded local E2E", async () => {
    const script = 'import("./playwright.config.ts").then(async () => { const m = await import("./lib/env-schema.ts"); const { parseEnv } = m.parseEnv ? m : m.default; if (!parseEnv(process.env).localE2E) throw new Error("E2E runner is unguarded"); console.log("runner ready"); })';
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", script], { env: localNodeEnv(runnerEnv) });
    expect(result.stdout).toContain("runner ready");
  });

  it("clears shell mail credentials and allowlist before seeding", async () => {
    const script = 'import("./playwright.config.ts").then(() => { for (const name of ["AUTH_RESEND_KEY", "EMAIL_FROM", "SIGNUP_ALLOWLIST"]) { if (process.env[name] !== "") throw new Error(name + ": runner must clear inherited values"); } console.log("runner isolated"); })';
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", script], {
      env: localNodeEnv({ ...runnerEnv, AUTH_RESEND_KEY: "fixture-key", EMAIL_FROM: "private-sender-canary", SIGNUP_ALLOWLIST: "private-allowlist-canary" }),
    });
    expect(result.stdout).toContain("runner isolated");
  });

  // GitHub #105: seed children (create-plan-context.ts, pa-local-requirements) refuse unless
  // E2E_DB_PORT names the fixture socket in DATABASE_URL. The runner must export both.
  it("exports the fixture database port that seed children check, matching DATABASE_URL", async () => {
    const script = 'import("./playwright.config.ts").then(async () => { const { dbPort } = await import("./tests/ui/env.mjs"); const url = new URL(process.env.DATABASE_URL); if (process.env.E2E_DB_PORT !== String(dbPort) || url.port !== process.env.E2E_DB_PORT || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("fixture port not exported"); console.log("fixture port " + process.env.E2E_DB_PORT); })';
    const unset = { ...runnerEnv } as Record<string, string | undefined>;
    delete unset.E2E_DB_PORT;
    const result = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", script], { env: localNodeEnv(unset) });
    expect(result.stdout).toContain("fixture port 54329");
  });

});

// Execute the published procedure itself so loader changes cannot silently
// break the owner's plain-Node command while tsx-based runner tests still pass.
const ownerSection = readFileSync(new URL("../../docs/specs/ci-hardening.md", import.meta.url), "utf8").split("**Owner pre-deploy gate for PR 1a")[1];
const ownerScript = ownerSection?.match(/```js\n([\s\S]*?)\n\s*```/)?.[1];
if (!ownerScript) throw new Error("Documented owner preflight snippet is missing");

const ownerRing = () => JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } });
const ownerFixture = {
  ...process.env,
  VERCEL: "1", VERCEL_ENV: "preview", E2E: undefined, E2E_AUTH_LIMITS: undefined,
  DATABASE_URL: "postgresql://fixture:fixture@db.invalid/fixture", AUTH_SECRET: "short",
  BETTER_AUTH_URL: "https://app.example.com", SIGNUP_ALLOWLIST: "private-owner-allowlist@example.com",
  AUTH_RESEND_KEY: "private-owner-provider-key", EMAIL_FROM: "noreply@example.com",
  MAIL_HASH_KEY: ownerRing(), MAIL_UNSUBSCRIBE_KEY: ownerRing(),
};

describe("docs/specs/ci-hardening.md · RLT-28 plain-Node owner preflight", () => {
  it("runs the documented plain-Node parser against a valid fixture", async () => {
    const result = await run(process.execPath, ["--input-type=module", "-e", ownerScript], { env: localNodeEnv(ownerFixture) });
    expect(result.stdout.trim()).toBe("PASS");
  });

  it("rejects a placeholder key with the variable name and no value", async () => {
    const canary = "private-owner-placeholder-canary-0123456789";
    let caught: unknown;
    try {
      await run(process.execPath, ["--input-type=module", "-e", ownerScript], { env: localNodeEnv({ ...ownerFixture, MAIL_HASH_KEY: JSON.stringify({ active: "fixture", keys: { fixture: canary } }) }) });
    } catch (error) { caught = error; }
    expect(caught).toMatchObject({ code: 1 });
    const output = caught as { stdout: string; stderr: string };
    expect(output.stderr).toContain("MAIL_HASH_KEY");
    expect(output.stderr).toContain("placeholder secrets are forbidden");
    expect(output.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    for (const value of [canary, ownerFixture.MAIL_UNSUBSCRIBE_KEY, ownerFixture.AUTH_SECRET, ownerFixture.DATABASE_URL, ownerFixture.SIGNUP_ALLOWLIST, ownerFixture.AUTH_RESEND_KEY]) {
      expect(output.stdout + output.stderr).not.toContain(value);
    }
  });
});
