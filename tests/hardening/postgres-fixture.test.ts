import { describe, expect, test } from "vitest";
import { createHardeningPool, hardeningDatabaseUrl } from "../concurrency/postgres";

const local = "postgresql://postgres:postgres@127.0.0.1:55432/realti_ci_hardening";

describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 Postgres fixture guard", () => {
  test("requires its dedicated URL even when the application has a DATABASE_URL", () => {
    expect(() => hardeningDatabaseUrl({ DATABASE_URL: local })).toThrow("HARDENING_TEST_DATABASE_URL is required");
  });

  test.each(["production", "preview", ""])('refuses a set VERCEL_ENV (%j)', (value) => {
    expect(() => hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: local, VERCEL_ENV: value })).toThrow("VERCEL_ENV");
  });

  test.each(["localhost", "127.0.0.1", "[::1]"])("accepts the disposable database on %s", (host) => {
    const url = `postgresql://postgres:postgres@${host}:5432/realti_ci_hardening`;
    expect(hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url })).toBe(url);
  });

  test("refuses the postgres service hostname outside CI", () => {
    expect(() => hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: local.replace("127.0.0.1", "postgres") })).toThrow();
  });

  test.each(["CI", "GITHUB_ACTIONS"])("accepts the postgres service with %s set", (flag) => {
    const url = local.replace("127.0.0.1", "postgres");
    expect(hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url, [flag]: "true" })).toBe(url);
  });

  test.each([` ${local}`, `${local} `, `${local}\n`, local.replace("postgres:postgres", "post\tgres:postgres"), `${local}\u0000`])(
    "rejects whitespace and control characters (%j)", (url) => {
      expect(() => hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url })).toThrow();
    },
  );

  test("malformed URL errors do not retain credentials in an input or cause property", () => {
    const url = "postgresql://postgres:private-test-password@[broken/realti_ci_hardening";
    let caught: unknown;
    try { hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("HARDENING_TEST_DATABASE_URL is not a valid URL");
    expect(caught).not.toHaveProperty("input");
    expect(caught).not.toHaveProperty("cause");
    expect(JSON.stringify(caught)).not.toContain("private-test-password");
  });

  test("passes parsed connection fields to pg, including IPv6 and decoded credentials", async () => {
    const pool = createHardeningPool({
      HARDENING_TEST_DATABASE_URL: "postgresql://test%40user:p%40ss%20word@[::1]:55432/realti_ci_hardening",
    });
    try {
      expect(pool.options).not.toHaveProperty("connectionString");
      expect(pool.options).toMatchObject({ host: "::1", port: 55432, database: "realti_ci_hardening", user: "test@user", password: "p@ss word" });
    } finally { await pool.end(); }
  });

  test.each([
    "postgresql://postgres:postgres@db.example.com/realti_ci_hardening",
    "postgresql://postgres:postgres@127.0.0.1/postgres",
    "postgresql://postgres:postgres@postgres/realti",
    "postgresql://postgres:postgres@localhost/realti_ci_hardening?host=db.example.com",
    "postgresql://postgres:postgres@localhost/realti_ci_hardening?dbname=realti",
    "https://localhost/realti_ci_hardening",
  ])("refuses an unsafe target (%s)", (url) => {
    expect(() => hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url })).toThrow("Postgres fixtures require");
  });
});
