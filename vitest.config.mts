import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/concurrency/**", ...(process.env.PROPERTY_FACTS_NETWORK_GUARD_CHILD === "1" ? [] : ["tests/tmp-network-guard-*/**"])],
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
