import path from "node:path";
import { defineConfig } from "vitest/config";

// Deliberately no tests/setup.ts: these tests must use real Postgres sessions.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/concurrency/*.test.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "."),
    },
  },
});
