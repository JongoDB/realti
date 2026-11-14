// Shared settings for the Playwright harness (config, dev server, and seeding).
// Override the ports when the defaults are taken, e.g. by another worktree:
//   E2E_APP_PORT  Next dev server port (default 3310)
//   E2E_DB_PORT   PGlite socket port (default 54329)
import { tmpdir } from "node:os";
import { join } from "node:path";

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
// The counter listener chooses its own free port. This private file advertises it to the runner.
export const queryCounterFile = join(tmpdir(), `realti-query-counter-${appPort}-${dbPort}.json`);
// The dev server listens on 127.0.0.1, and the browser reaches it as localhost: WebAuthn rejects
// an IP address as the passkey's relying party (docs/specs/sign-in-and-account.md § Auth
// configuration), so BETTER_AUTH_URL and every page use this origin.
export const appOrigin = `http://localhost:${appPort}`;
// Where the dev server listens, for the readiness check: Node may resolve localhost to ::1 first.
export const listenOrigin = `http://127.0.0.1:${appPort}`;
export const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres`;
export const authSecret = "test-secret-test-secret-test-secret";
export const mailHashKey = JSON.stringify({ active: "test1", keys: { test1: "synthetic-mail-hash-key-for-local-tests-only" } });
export const mailUnsubscribeKey = JSON.stringify({ active: "test1", keys: { test1: "synthetic-mail-unsubscribe-key-local-tests-only" } });
