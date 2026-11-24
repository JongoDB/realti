import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.E2E === "1") {
    const { assertLocalE2E } = await import("./lib/env-schema");
    assertLocalE2E(process.env);
    const [{ setMailerForTests }, { LocalMailer }, { setBlobStoreForTests, createMemoryBlobStore }] = await Promise.all([
      import("./lib/email/mailer"), import("./lib/email/local-mailer"), import("./lib/photos/blob-store"),
    ]);
    setMailerForTests(new LocalMailer());
    setBlobStoreForTests(createMemoryBlobStore());
  }
  const { getEnv } = await import("./lib/env");
  const env = getEnv();
  // Next also registers instrumentation in build workers; leave those consoles
  // and all build diagnostics alone.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { installProductionConsole } = await import("./lib/observability/console");
  installProductionConsole();
  if (env.NEXT_PUBLIC_SENTRY_DSN) {
    const { initializeServerMonitoring } = await import("./lib/observability/server");
    await initializeServerMonitoring(env.NEXT_PUBLIC_SENTRY_DSN);
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { captureError } = await import("./lib/observability/capture");
  await captureError(error, { route: context.routePath, occurrence: request.headers });
};
