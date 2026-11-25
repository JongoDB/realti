import path from "node:path";
import { defineConfig } from "vitest/config";
import { networkGuardScratchGlob, rootTestExcludes } from "./tests/helpers/test-discovery.mts";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: rootTestExcludes.filter(pattern => process.env.PROPERTY_FACTS_NETWORK_GUARD_CHILD !== "1" || pattern !== networkGuardScratchGlob),
    // Page renders against PGlite can pass 5s when the machine is busy.
    testTimeout: 20000,
    // Each file boots an isolated clone of the schema built by globalSetup.
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/server-only.ts"),
      "@": path.resolve(import.meta.dirname, "."),
    },
  },
});
