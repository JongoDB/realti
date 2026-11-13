import path from "node:path";
import { defineConfig } from "vitest/config";

// Keep network/env guards and server-only imports, without Next page mocks or a DB replacement.
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/concurrency/setup.ts"],
    include: ["tests/concurrency/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/server-only.ts"),
      "@": path.resolve(import.meta.dirname, "."),
    },
  },
});
