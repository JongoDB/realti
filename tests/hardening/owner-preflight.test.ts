import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
const script = 'import { parseEnv } from "./lib/env-schema.ts"; try { parseEnv(process.env); console.log("PASS"); } catch (error) { console.error(error.message); process.exitCode = 1; }';
const ring = () => JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } });
const fixture = {
  ...process.env,
  VERCEL: "1", VERCEL_ENV: "preview", E2E: undefined, E2E_AUTH_LIMITS: undefined,
  DATABASE_URL: "postgresql://fixture:fixture@db.invalid/fixture", AUTH_SECRET: "short",
  BETTER_AUTH_URL: "https://app.example.com", SIGNUP_ALLOWLIST: "private-owner-allowlist@example.com",
  AUTH_RESEND_KEY: "private-owner-provider-key", EMAIL_FROM: "noreply@example.com",
  MAIL_HASH_KEY: ring(), MAIL_UNSUBSCRIBE_KEY: ring(),
};

describe("docs/specs/ci-hardening.md · RLT-28 plain-Node owner preflight", () => {
  it("runs the documented plain-Node parser against a valid fixture", async () => {
    const result = await run(process.execPath, ["--input-type=module", "-e", script], { env: fixture });
    expect(result.stdout.trim()).toBe("PASS");
  });

  it("rejects a placeholder key with the variable name and no value", async () => {
    const canary = "private-owner-placeholder-canary-0123456789";
    let caught: unknown;
    try {
      await run(process.execPath, ["--input-type=module", "-e", script], { env: { ...fixture, MAIL_HASH_KEY: JSON.stringify({ active: "fixture", keys: { fixture: canary } }) } });
    } catch (error) { caught = error; }
    expect(caught).toMatchObject({ code: 1 });
    const output = caught as { stdout: string; stderr: string };
    expect(output.stderr).toContain("MAIL_HASH_KEY");
    expect(output.stderr).toContain("placeholder secrets are forbidden");
    expect(output.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    for (const value of [canary, fixture.MAIL_UNSUBSCRIBE_KEY, fixture.AUTH_SECRET, fixture.DATABASE_URL, fixture.SIGNUP_ALLOWLIST, fixture.AUTH_RESEND_KEY]) {
      expect(output.stdout + output.stderr).not.toContain(value);
    }
  });
});
