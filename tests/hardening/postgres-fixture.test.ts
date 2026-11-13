import { describe, expect, test } from "vitest";
import { hardeningDatabaseUrl } from "../concurrency/postgres";

const local = "postgresql://postgres:postgres@127.0.0.1:55432/realti_ci_hardening";

describe("docs/specs/ci-hardening.md · RLT-105 / RLT-28 Postgres fixture guard", () => {
  test("requires its dedicated URL even when the application has a DATABASE_URL", () => {
    expect(() => hardeningDatabaseUrl({ DATABASE_URL: local })).toThrow("HARDENING_TEST_DATABASE_URL is required");
  });

  test.each(["production", "preview", ""])('refuses a set VERCEL_ENV (%j)', (value) => {
    expect(() => hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: local, VERCEL_ENV: value })).toThrow("VERCEL_ENV");
  });

  test.each(["postgres", "localhost", "127.0.0.1", "[::1]"])("accepts the disposable database on %s", (host) => {
    const url = `postgresql://postgres:postgres@${host}:5432/realti_ci_hardening`;
    expect(hardeningDatabaseUrl({ HARDENING_TEST_DATABASE_URL: url })).toBe(url);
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
