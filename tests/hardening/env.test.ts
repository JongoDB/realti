import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Vitest has no Next loader: inject the same local E2E fixture at its build seam.
vi.mock("../../lib/email/local-mailer", async () => {
  const { E2EMailer } = await import("../ui/mailer");
  return { LocalMailer: E2EMailer };
});

const deployed = {
  DATABASE_URL: "postgresql://fixture:fixture@db.example.com/realti_fixture",
  AUTH_SECRET: "short",
  BETTER_AUTH_URL: "https://app.example.com",
  SIGNUP_ALLOWLIST: "member@example.com",
  AUTH_RESEND_KEY: "fixture-key",
  EMAIL_FROM: "Realti <noreply@example.com>",
  MAIL_HASH_KEY: JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } }),
  MAIL_UNSUBSCRIBE_KEY: JSON.stringify({ active: "fixture", keys: { fixture: randomBytes(32).toString("hex") } }),
};

function configEnv(environment: string) {
  for (const [name, value] of Object.entries(deployed)) vi.stubEnv(name, value);
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("E2E", undefined);
  vi.stubEnv("E2E_AUTH_LIMITS", undefined);
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("docs/specs/ci-hardening.md · RLT-28 build and runtime configuration", () => {
  for (const environment of ["production", "preview"]) {
    for (const name of ["BETTER_AUTH_URL", "SIGNUP_ALLOWLIST"]) {
      it(`${environment} config rejects missing ${name} before runtime`, async () => {
        configEnv(environment);
        vi.stubEnv(name, undefined);
        await expect(import("../../next.config")).rejects.toThrow(name);
      });
    }
  }
});

describe("docs/specs/ci-hardening.md · RLT-28 pure env contract", () => {
  async function parse(values: Record<string, string | undefined>) {
    const { parseEnv } = await import("../../lib/env-schema");
    return parseEnv(values);
  }

  describe("docs/specs/native-apps.md", () => {
    it.each(["production", "preview", undefined])("APPLE_TEAM_ID is optional in %s and preserves a valid configured prefix", async (environment) => {
      expect((await parse({ ...deployed, VERCEL_ENV: environment })).APPLE_TEAM_ID).toBeUndefined();
      expect((await parse({ ...deployed, VERCEL_ENV: environment, APPLE_TEAM_ID: "TESTTEAM01" })).APPLE_TEAM_ID).toBe("TESTTEAM01");
    });

    it.each(["", "bad-team", "testteam01", "TESTTEAM0", "TESTTEAM012", "TESTTEAM01\n", "private-apple-canary"])("rejects malformed APPLE_TEAM_ID by name without printing its value (%#)", async (team) => {
      let caught: unknown;
      try { await parse({ ...deployed, VERCEL_ENV: "preview", APPLE_TEAM_ID: team }); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(Error);
      expect(String(caught)).toContain("APPLE_TEAM_ID");
      if (team) expect(String(caught)).not.toContain(team);
      expect(caught).not.toHaveProperty("cause");
      expect(caught).not.toHaveProperty("input");
      expect(caught).not.toHaveProperty("issues");
    });
  });

  it("preserves an existing short secret and needs no monitoring or blob service", async () => {
    expect(await parse({ ...deployed, VERCEL_ENV: "production" })).toMatchObject({ AUTH_SECRET: "short", mailTransport: "resend" });
  });

  it("local memory mail needs no external credentials", async () => {
    const values = { ...deployed, DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/fixture", BETTER_AUTH_URL: "http://localhost:3338", AUTH_RESEND_KEY: "  ", EMAIL_FROM: undefined, SIGNUP_ALLOWLIST: undefined };
    expect(await parse(values)).toMatchObject({ mailTransport: "memory", localE2E: false });
    expect(await parse({ ...values, E2E: "1", E2E_AUTH_LIMITS: "on" })).toMatchObject({ localE2E: true });
  });

  it.each(["DATABASE_URL", "AUTH_SECRET", "BETTER_AUTH_URL"])("local memory still requires %s", async (name) => {
    await expect(parse({ ...deployed, AUTH_RESEND_KEY: undefined, [name]: undefined })).rejects.toThrow(name);
  });

  it.each(["noreply@example.com", "Realti <noreply@example.com>"])("accepts sender %s", async (sender) => {
    await expect(parse({ ...deployed, EMAIL_FROM: sender })).resolves.toBeDefined();
  });

  it.each(["bad", "Realti <bad>", "a@example.com, b@example.com", "Realti\nBcc: a@example.com <noreply@example.com>"])("rejects invalid sender without exposing it (%#)", async (sender) => {
    await expect(parse({ ...deployed, EMAIL_FROM: sender })).rejects.toThrow("EMAIL_FROM");
  });

  it.each(["", "https://db.example.com/fixture", "postgresql:///fixture", "postgresql://db.example.com/"])("rejects malformed DB URL (%#)", async (url) => {
    await expect(parse({ ...deployed, DATABASE_URL: url })).rejects.toThrow("DATABASE_URL");
  });

  it.each(["", "relative", "http://app.example.com", "https://user:password@app.example.com", "https://app.example.com/path", "https://app.example.com/?private=canary", "https://app.example.com/#canary", "https://app.example.com/a/..", " https://app.example.com"])("rejects invalid auth origin (%#)", async (origin) => {
    await expect(parse({ ...deployed, BETTER_AUTH_URL: origin })).rejects.toThrow("BETTER_AUTH_URL");
  });

  it.each(["production", "preview", ""])("a set VERCEL_ENV (%j) rejects loopback, absent allowlist and test overrides even in CI", async (environment) => {
    const values = { ...deployed, VERCEL_ENV: environment, CI: "1" };
    await expect(parse({ ...values, BETTER_AUTH_URL: "https://localhost:3338" })).rejects.toThrow("BETTER_AUTH_URL");
    await expect(parse({ ...values, SIGNUP_ALLOWLIST: undefined })).rejects.toThrow("SIGNUP_ALLOWLIST");
    await expect(parse({ ...values, E2E: "1" })).rejects.toThrow("E2E");
    await expect(parse({ ...values, E2E_AUTH_LIMITS: "off" })).rejects.toThrow("E2E_AUTH_LIMITS");
  });

  it.each(["", "bad", "a@example.com,", "a@example.com,private-canary"])("rejects invalid deployed allowlist (%#)", async (list) => {
    await expect(parse({ ...deployed, VERCEL_ENV: "preview", SIGNUP_ALLOWLIST: list })).rejects.toThrow("SIGNUP_ALLOWLIST");
  });

  it("accepts normalized allowlist members", async () => {
    await expect(parse({ ...deployed, VERCEL_ENV: "preview", SIGNUP_ALLOWLIST: " A@Example.com, b@example.com " })).resolves.toBeDefined();
  });

  it("configured local Resend requires a sender, while deployed mail requires a key", async () => {
    await expect(parse({ ...deployed, EMAIL_FROM: undefined })).rejects.toThrow("EMAIL_FROM");
    await expect(parse({ ...deployed, VERCEL_ENV: "preview", AUTH_RESEND_KEY: " " })).rejects.toThrow("AUTH_RESEND_KEY");
  });

  it.each([{ E2E: "1" }, { E2E_AUTH_LIMITS: "off" }, { LISTING_PROVENANCE_ENABLED: "yes" }])("rejects unguarded overrides (%#)", async (override) => {
    await expect(parse({ ...deployed, ...override })).rejects.toThrow(Object.keys(override)[0]);
  });

  it("returns only names and static reasons, with no input/cause dumps", async () => {
    let caught: unknown;
    try { await parse({ ...deployed, DATABASE_URL: "postgresql://user:private-canary@[broken/db", SIGNUP_ALLOWLIST: "private-canary", BETTER_AUTH_URL: "private-canary" }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(Error);
    expect(String(caught)).toContain("DATABASE_URL");
    expect(String(caught)).not.toContain("private-canary");
    expect(JSON.stringify(caught)).not.toContain("private-canary");
    expect(caught).not.toHaveProperty("cause");
    expect(caught).not.toHaveProperty("input");
    expect(caught).not.toHaveProperty("issues");
  });
});

describe("docs/specs/ci-hardening.md · RLT-28 runtime readiness and local services", () => {
  it("Node registration refuses missing core env before readiness", async () => {
    configEnv("production");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("BETTER_AUTH_URL", undefined);
    const { register } = await import("../../instrumentation");
    await expect(register()).rejects.toThrow("BETTER_AUTH_URL");
  });

  it("lazy auth, DB and mail recheck configuration outside Next", async () => {
    configEnv("production");
    vi.stubEnv("DATABASE_URL", "malformed-private-canary");
    const { getDb } = await import("../../lib/db/client");
    const { getAuth } = await import("../../lib/auth");
    const { getMailer } = await import("../../lib/email/mailer");
    expect(() => getDb()).toThrow("DATABASE_URL");
    expect(() => getAuth()).toThrow("DATABASE_URL");
    expect(() => getMailer()).toThrow("DATABASE_URL");
  });

  it("local mail is retained in memory with no network or console transport", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("AUTH_RESEND_KEY", "");
    vi.stubEnv("EMAIL_FROM", undefined);
    const { getMailTransport } = await import("../../lib/email/mailer");
    const { MemoryMailer } = await import("../../lib/email/memory-mailer");
    const mailer = getMailTransport();
    expect(mailer).toBeInstanceOf(MemoryMailer);
    const mail = { to: "fixture@example.com", subject: "fixture", text: "fixture" };
    await mailer.send(mail);
    expect((mailer as InstanceType<typeof MemoryMailer>).sent).toEqual([mail]);
  });

  it("guarded Node E2E installs memory blob and mail adapters before readiness", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("E2E", "1");
    vi.stubEnv("DATABASE_URL", "postgresql://fixture:fixture@127.0.0.1:1/fixture");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3338");
    vi.stubEnv("AUTH_RESEND_KEY", "");
    vi.stubEnv("EMAIL_FROM", undefined);
    const { register } = await import("../../instrumentation");
    await register();
    const { getBlobStore, setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    const { getMailTransport, setMailerForTests } = await import("../../lib/email/mailer");
    const { MemoryMailer } = await import("../../lib/email/memory-mailer");
    try {
      const store = getBlobStore();
      await store.put("fixture", new Uint8Array([1, 2]), "image/png");
      expect(await store.read("fixture")).toEqual({ body: new Uint8Array([1, 2]), byteSize: 2 });
      expect(getMailTransport()).toBeInstanceOf(MemoryMailer);
    } finally { setBlobStoreForTests(null); setMailerForTests(null); }
  });

  it("deployed entry points reject injected memory services", async () => {
    configEnv("preview");
    const { getMailTransport, setMailerForTests } = await import("../../lib/email/mailer");
    const { MemoryMailer } = await import("../../lib/email/memory-mailer");
    const { getBlobStore, setBlobStoreForTests, createMemoryBlobStore } = await import("../../lib/photos/blob-store");
    setMailerForTests(new MemoryMailer());
    setBlobStoreForTests(createMemoryBlobStore());
    try {
      expect(() => getMailTransport()).toThrow("VERCEL_ENV");
      expect(() => getBlobStore()).toThrow("VERCEL_ENV");
    } finally { setMailerForTests(null); setBlobStoreForTests(null); }
  });
});

describe("docs/specs/ci-hardening.md · RLT-28 origin and fixture boundary", () => {
  it.each(["https://@app.example.com", "https://localhost.", "https://127.0.0.2"])("rejects credentials or deployed loopback aliases (%#)", async (origin) => {
    const { parseEnv } = await import("../../lib/env-schema");
    expect(() => parseEnv({ ...deployed, VERCEL_ENV: "preview", BETTER_AUTH_URL: origin })).toThrow("BETTER_AUTH_URL");
  });

  it("rejects a database query override in local E2E", async () => {
    const { parseEnv } = await import("../../lib/env-schema");
    expect(() => parseEnv({ ...deployed, E2E: "1", BETTER_AUTH_URL: "http://localhost:3338", DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1/fixture?host=remote.example.com" })).toThrow("E2E");
  });
});

describe("docs/specs/ci-hardening.md · RLT-28 review regressions", () => {
  it.each(["production", "preview"])("%s rejects IPv4-mapped IPv6 loopback auth origins", async (environment) => {
    const { parseEnv } = await import("../../lib/env-schema");
    expect(() => parseEnv({ ...deployed, VERCEL_ENV: environment, BETTER_AUTH_URL: "https://[::ffff:127.0.0.1]:3338" })).toThrow("BETTER_AUTH_URL");
  });

  it.each(["postgresql://fixture:%FF@db.example.com/fixture", "postgresql://%FF:fixture@db.example.com/fixture", "postgresql://fixture:fixture@db.example.com/%FF"])("rejects invalid PostgreSQL percent encoding without exposing credentials (%#)", async (database) => {
    const { parseEnv } = await import("../../lib/env-schema");
    expect(() => parseEnv({ ...deployed, DATABASE_URL: database })).toThrow("DATABASE_URL");
  });

  it("memory blob adapter registration survives separate module graphs", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL_ENV", undefined);
    const first = await import("../../lib/photos/blob-store");
    const store = first.createMemoryBlobStore();
    first.setBlobStoreForTests(store);
    vi.resetModules();
    const second = await import("../../lib/photos/blob-store");
    try { expect(second.getBlobStore()).toBe(store); }
    finally { first.setBlobStoreForTests(null); second.setBlobStoreForTests(null); }
  });
});

describe("docs/specs/ci-hardening.md · RLT-28 independent review fixes", () => {
  it("Vercel config fails closed without its environment marker", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", undefined);
    await expect(import("../../next.config")).rejects.toThrow("VERCEL_ENV");
    const { parseEnv } = await import("../../lib/env-schema");
    expect(() => parseEnv({ ...deployed, VERCEL: "1" })).toThrow("VERCEL_ENV");
  });

  it("a validated config prints a fixed environment label without values", async () => {
    configEnv("preview");
    const output = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await import("../../next.config");
      expect(output.mock.calls).toEqual([["configuration validated (preview)"]]);
    } finally { output.mockRestore(); }
  });

  it("local builds can import config with no runtime configuration", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    for (const name of Object.keys(deployed)) vi.stubEnv(name, undefined);
    await expect(import("../../next.config")).resolves.toBeDefined();
  });

  it("every deployed required name is enforced by the parser", async () => {
    const { parseEnv, requiredEnvNames } = await import("../../lib/env-schema");
    for (const name of requiredEnvNames) {
      expect(() => parseEnv({ ...deployed, VERCEL_ENV: "preview", [name]: undefined }), name).toThrow(name);
    }
  });

  it("deployed getDb refuses an injected database without opening a connection", async () => {
    configEnv("preview");
    const { getDb, setTestDb } = await import("../../lib/db/client");
    // No database operation may be reached, so a sentinel is sufficient here.
    setTestDb({} as ReturnType<typeof getDb>);
    try { expect(() => getDb()).toThrow("VERCEL_ENV"); }
    finally { setTestDb(null); }
  });

  it("registered memory mail overrides a configured real key across module graphs", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("E2E", "1");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("DATABASE_URL", "postgresql://fixture:fixture@127.0.0.1:1/fixture");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3338");
    const { register } = await import("../../instrumentation");
    await register();
    const first = await import("../../lib/email/mailer");
    const expected = first.getMailTransport();
    vi.resetModules();
    const second = await import("../../lib/email/mailer");
    const { setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    try { expect(second.getMailTransport()).toBe(expected); }
    finally { first.setMailerForTests(null); second.setMailerForTests(null); setBlobStoreForTests(null); }
  });
});

describe("docs/specs/ci-hardening.md · RLT-28 explicit mail failure fixture", () => {
  it("guarded E2E keeps invite failure coverage independent of absent credentials", async () => {
    configEnv("preview");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("E2E", "1");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("DATABASE_URL", "postgresql://fixture:fixture@127.0.0.1:1/fixture");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3338");
    const { register } = await import("../../instrumentation");
    await register();
    const { getMailTransport, setMailerForTests } = await import("../../lib/email/mailer");
    const { setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    try {
      await expect(getMailTransport().send({ to: "cousin@example.com", subject: "fixture", text: "fixture" })).rejects.toThrow("fixture_mail_failure");
      await expect(getMailTransport().send({ to: "other@example.com", subject: "fixture", text: "fixture" })).resolves.toMatchObject({ providerId: expect.any(String) });
    } finally { setMailerForTests(null); setBlobStoreForTests(null); }
  });
});
