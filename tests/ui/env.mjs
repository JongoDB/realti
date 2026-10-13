// Shared settings for the Playwright harness (config, dev server, and seeding).
// Override the ports when the defaults are taken, e.g. by another worktree:
//   E2E_APP_PORT  Next dev server port (default 3310)
//   E2E_DB_PORT   PGlite socket port (default 54329)

function port(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${name} must be a port number, got "${raw}"`);
  }
  return value;
}

export const appPort = port("E2E_APP_PORT", 3310);
export const dbPort = port("E2E_DB_PORT", 54329);
export const appOrigin = `http://127.0.0.1:${appPort}`;
export const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres`;
export const authSecret = "test-secret-test-secret-test-secret";
