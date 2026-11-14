import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "../../lib/env-schema";

const ring = (secret = randomBytes(32).toString("base64url")) => JSON.stringify({ active: "fixture", keys: { fixture: secret } });
const deployed = {
  DATABASE_URL: "postgresql://fixture:fixture@db.invalid/fixture", AUTH_SECRET: "short", BETTER_AUTH_URL: "https://app.example.com",
  SIGNUP_ALLOWLIST: "member@example.com", AUTH_RESEND_KEY: "fixture-key", EMAIL_FROM: "noreply@example.com",
  MAIL_HASH_KEY: ring(), MAIL_UNSUBSCRIBE_KEY: ring(),
};

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("docs/specs/ci-hardening.md · RLT-28 metered-mail env contract", () => {
  for (const environment of ["production", "preview"]) {
    for (const name of ["MAIL_HASH_KEY", "MAIL_UNSUBSCRIBE_KEY"] as const) {
      it.each([
        { label: "missing", raw: undefined }, { label: "malformed", raw: "private-mail-env-canary" },
        { label: "short-placeholder", raw: JSON.stringify({ active: "v1", keys: { v1: "replace-me" } }) },
        { label: "long-placeholder", raw: JSON.stringify({ active: "v1", keys: { v1: "REPLACE_WITH_INDEPENDENT_SECRET_AT_LEAST_32_CHARACTERS" } }) },
      ])(`${environment} config refuses ${name}: $label`, async ({ label, raw }) => {
        for (const [key, value] of Object.entries(deployed)) vi.stubEnv(key, value);
        vi.stubEnv("VERCEL_ENV", environment); vi.stubEnv("VERCEL", "1"); vi.stubEnv("E2E", undefined); vi.stubEnv("E2E_AUTH_LIMITS", undefined);
        vi.stubEnv(name, raw);
        const configured = import("../../next.config");
        await expect(configured).rejects.toThrow(name);
        if (label === "long-placeholder") await expect(configured).rejects.toThrow(/placeholder secrets/);
      });
    }
  }

  it("keeps existing short AUTH_SECRET while accepting independent keyrings", () => {
    expect(parseEnv({ ...deployed, VERCEL_ENV: "preview" }).AUTH_SECRET).toBe("short");
  });

  it("runtime recheck rejects a missing hash key", async () => {
    for (const [key, value] of Object.entries(deployed)) vi.stubEnv(key, value);
    vi.stubEnv("VERCEL_ENV", "preview"); vi.stubEnv("MAIL_HASH_KEY", undefined);
    const { getEnv } = await import("../../lib/env-runtime");
    expect(() => getEnv()).toThrow("MAIL_HASH_KEY");
  });

  it("rejects unsubscribe reuse of any retained hash secret without exposing values", () => {
    const privateSecret = `private-mail-key-canary-${randomBytes(24).toString("hex")}`;
    const values = { ...deployed, VERCEL_ENV: "production", MAIL_HASH_KEY: JSON.stringify({ active: "new", keys: { old: privateSecret, new: randomBytes(32).toString("hex") } }), MAIL_UNSUBSCRIBE_KEY: ring(privateSecret) };
    let error: unknown;
    try { parseEnv(values); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain("MAIL_UNSUBSCRIBE_KEY");
    expect(String(error)).not.toContain(privateSecret);
    expect(JSON.stringify(error)).not.toContain(privateSecret);
    expect(error).not.toHaveProperty("cause");
    expect(error).not.toHaveProperty("issues");
  });

  it("local memory fixtures can omit both keys", () => {
    expect(parseEnv({ ...deployed, AUTH_RESEND_KEY: "", EMAIL_FROM: undefined, MAIL_HASH_KEY: undefined, MAIL_UNSUBSCRIBE_KEY: undefined }).mailTransport).toBe("memory");
  });

  it("reuses main's synthetic runner and dev-child keyrings in local memory mode", async () => {
    const { mailHashKey, mailUnsubscribeKey } = await import("../ui/env.mjs");
    const { parseMailKeyring } = await import("../../lib/email/keys");
    expect(() => parseMailKeyring("MAIL_HASH_KEY", mailHashKey)).not.toThrow();
    expect(() => parseMailKeyring("MAIL_UNSUBSCRIBE_KEY", mailUnsubscribeKey, mailHashKey)).not.toThrow();
    expect(parseEnv({ ...deployed, AUTH_RESEND_KEY: "", EMAIL_FROM: undefined, MAIL_HASH_KEY: mailHashKey, MAIL_UNSUBSCRIBE_KEY: mailUnsubscribeKey }).mailTransport).toBe("memory");
  });

});
