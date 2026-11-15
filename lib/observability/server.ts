import { initializeMonitoring } from "./sentry";

export async function initializeServerMonitoring(dsn: string | undefined) {
  await initializeMonitoring(dsn, async () => {
    const sdk = await import("@sentry/nextjs");
    return {
      init: options => sdk.init({ ...options, skipOpenTelemetrySetup: true, registerEsmLoaderHooks: false }),
      captureEvent: sdk.captureEvent,
      transport: sdk.makeNodeTransport,
    };
  });
}
