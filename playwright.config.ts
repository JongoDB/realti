import { defineConfig } from "@playwright/test";
import { appOrigin, appPort, authSecret, databaseUrl, dbPort } from "./tests/ui/env.mjs";

// Seeding must reach the same PGlite socket the dev server uses, so the
// port-derived values win over anything already in the shell.
process.env.DATABASE_URL = databaseUrl;
process.env.AUTH_SECRET ??= authSecret;
process.env.BETTER_AUTH_URL = appOrigin;

export default defineConfig({
  testDir: "tests/ui",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 120_000,
  use: {
    baseURL: appOrigin,
    viewport: { width: 390, height: 844 },
  },
  webServer: {
    command: "node tests/ui/dev-server.mjs",
    env: { E2E_APP_PORT: String(appPort), E2E_DB_PORT: String(dbPort) },
    url: `${appOrigin}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
