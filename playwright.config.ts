import { localNodeEnv } from "./tests/helpers/local-node-env.mjs";
import { defineConfig } from "@playwright/test";
import { appOrigin, appPort, authSecret, databaseUrl, dbPort, listenOrigin, mailHashKey, mailUnsubscribeKey } from "./tests/ui/env.mjs";

// Seeding must reach the same PGlite socket the dev server uses, so the
// port-derived values win over anything already in the shell.
process.env.E2E = "1";
process.env.DATABASE_URL = databaseUrl;
// Seed children check that DATABASE_URL names this socket (GitHub #105), so export its port too.
process.env.E2E_DB_PORT = String(dbPort);
process.env.AUTH_SECRET ??= authSecret;
process.env.BETTER_AUTH_URL = appOrigin;
process.env.MAIL_HASH_KEY = mailHashKey;
process.env.MAIL_UNSUBSCRIBE_KEY = mailUnsubscribeKey;
// The runner also seeds mail; shell credentials must never select an external transport.
process.env.AUTH_RESEND_KEY = "";
process.env.EMAIL_FROM = "";
process.env.SIGNUP_ALLOWLIST = "";

export default defineConfig({
  testDir: "tests/ui",
  testMatch: "**/*.spec.ts",
  // These proofs require next start; keep the existing dev suite unchanged before CI wiring lands.
  testIgnore: process.env.E2E_NEXT === "start" ? [] : ["**/ci-hardening-*.spec.ts"],
  workers: 1,
  timeout: 120_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: appOrigin,
    viewport: { width: 390, height: 844 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node tests/ui/dev-server.mjs",
    // E2E=1 serves the test-only primitives harness (app/%5F_e2e/primitives).
    env: { ...localNodeEnv({}), PATH: process.env.PATH ?? "", E2E_APP_PORT: String(appPort), E2E_DB_PORT: String(dbPort), E2E: "1", E2E_NEXT: process.env.E2E_NEXT ?? "" },
    url: `${listenOrigin}/login`,
    reuseExistingServer: false,
    // E2E_NEXT=start builds first (tests/ui/dev-server.mjs).
    timeout: process.env.E2E_NEXT === "start" ? 420_000 : 180_000,
  },
});
