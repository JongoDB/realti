import { initializeMonitoring } from "./sentry";
import { captureError, enableCaptureQueue } from "./capture";

export function installBrowserCapture() {
  enableCaptureQueue();
  window.addEventListener("error", event => captureError(event.error, { route: window.location.pathname }));
  window.addEventListener("unhandledrejection", event => captureError(event.reason, { route: window.location.pathname }));
}
export async function initializeBrowserMonitoring(dsn: string | undefined) {
  await initializeMonitoring(dsn, async () => {
    const sdk = await import("@sentry/nextjs");
    return {
      init: options => sdk.init({ ...options }),
      captureEvent: sdk.captureEvent,
      transport: sdk.makeFetchTransport,
    };
  });
}
