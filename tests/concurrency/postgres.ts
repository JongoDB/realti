import { Pool } from "pg";

// Never use DATABASE_URL: only an explicitly supplied disposable fixture is allowed.
export function hardeningDatabaseUrl(env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL_ENV !== undefined) throw new Error("Postgres fixtures refuse a set VERCEL_ENV");
  const value = env.HARDENING_TEST_DATABASE_URL;
  if (!value) throw new Error("HARDENING_TEST_DATABASE_URL is required; start the disposable Postgres service");
  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["postgres", "localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/realti_ci_hardening" ||
    url.search || url.hash
  ) {
    throw new Error("Postgres fixtures require realti_ci_hardening on postgres or local loopback, without URL options");
  }
  return value;
}

export function createHardeningPool(env: Record<string, string | undefined> = process.env) {
  return new Pool({
    connectionString: hardeningDatabaseUrl(env),
    // Leave room for all 31 attempts and an observer in later hardening races.
    max: 40,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idleTimeoutMillis: 1_000,
  });
}
