import { config as configureZod } from "zod";
import { initializeBrowserMonitoring } from "./lib/observability/browser";

// Zod's optional JIT probe itself produces a CSP violation, even when caught.
// Configure it synchronously before client schemas initialize and hydrate.
configureZod({ jitless: true });

// Synchronous before hydration; no DSN means no listeners or transport.
if (process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()) {
  try { initializeBrowserMonitoring(process.env.NEXT_PUBLIC_SENTRY_DSN); } catch { /* Monitoring cannot break hydration. */ }
}
