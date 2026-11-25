import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The probe needs a fresh migrated clone rather than the main E2E socket.
// Import ESM natively at runtime: Playwright's CJS collection hook otherwise
// compiles db-snapshot.mjs's import.meta into a CommonJS module.
export async function createRateLimitDatabase() {
  const snapshotUrl = pathToFileURL(join(process.cwd(), "tests/helpers/db-snapshot.mjs")).href;
  const { createTestDatabase }: typeof import("../helpers/db-snapshot.mjs") = await import(snapshotUrl);
  return createTestDatabase();
}
