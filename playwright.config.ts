import { defineConfig } from "@playwright/test";
import { appOrigin, authSecret, databaseUrl } from "./tests/ui/env.mjs";

process.env.DATABASE_URL ??= databaseUrl;
process.env.AUTH_SECRET ??= authSecret;
process.env.BETTER_AUTH_URL ??= appOrigin;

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
    url: `${appOrigin}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
