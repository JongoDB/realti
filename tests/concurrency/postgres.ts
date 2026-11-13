import { Pool } from "pg";

// Never use DATABASE_URL: only an explicitly supplied disposable fixture is allowed.
function hardeningDatabaseTarget(env: Record<string, string | undefined>) {
  if (env.VERCEL_ENV !== undefined) throw new Error("Postgres fixtures refuse a set VERCEL_ENV");
  const value = env.HARDENING_TEST_DATABASE_URL;
  if (!value) throw new Error("HARDENING_TEST_DATABASE_URL is required; start the disposable Postgres service");
  if ([...value].some((char) => /\s/u.test(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    throw new Error("HARDENING_TEST_DATABASE_URL must not contain whitespace or control characters");
  }
  let url: URL;
  try { url = new URL(value); } catch {
    throw new Error("HARDENING_TEST_DATABASE_URL is not a valid URL");
  }
  const serviceHost = url.hostname === "postgres" && Boolean(env.CI || env.GITHUB_ACTIONS);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !(serviceHost || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) ||
    url.pathname !== "/realti_ci_hardening" ||
    url.search || url.hash
  ) {
    throw new Error("Postgres fixtures require realti_ci_hardening on postgres or local loopback, without URL options");
  }
  return url;
}

export function hardeningDatabaseUrl(env: Record<string, string | undefined> = process.env) {
  return hardeningDatabaseTarget(env).href;
}

export function createHardeningPool(env: Record<string, string | undefined> = process.env) {
  const url = hardeningDatabaseTarget(env);
  return new Pool({
    // Do not let pg's connection-string parser reinterpret the validated target.
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 5432),
    database: "realti_ci_hardening",
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    // Leave room for all 31 attempts and an observer in later hardening races.
    max: 40,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idleTimeoutMillis: 1_000,
  });
}
