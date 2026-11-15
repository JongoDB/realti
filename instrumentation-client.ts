import { installBrowserCapture, initializeBrowserMonitoring } from "./lib/observability/browser";

// Install synchronously before hydration. With no DSN there are no SDK imports,
// listeners or transport, and browser Next/React console diagnostics stay intact.
if (process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()) {
  installBrowserCapture();
  void initializeBrowserMonitoring(process.env.NEXT_PUBLIC_SENTRY_DSN);
}
