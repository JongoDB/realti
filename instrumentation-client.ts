import { initializeBrowserMonitoring } from "./lib/observability/browser";

// Synchronous before hydration; no DSN means no listeners or transport.
if (process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()) {
  try { initializeBrowserMonitoring(process.env.NEXT_PUBLIC_SENTRY_DSN); } catch { /* Monitoring cannot break hydration. */ }
}
