import { initializeMonitoring } from "./sentry";
import { captureError } from "./capture";

const installed = Symbol.for("realti.private-browser-errors");
export function initializeBrowserMonitoring(dsn: string | undefined) {
  if (!dsn?.trim()) return;
  const target = window as Window & { [installed]?: boolean };
  if (target[installed]) return;
  initializeMonitoring(dsn, undefined, 10);
  target[installed] = true;
  window.addEventListener("error", event => {
    if (event.error == null && event.message === "Script error.") return;
    void captureError(event.error, { route: window.location.pathname });
  });
  window.addEventListener("unhandledrejection", event => { void captureError(event.reason, { route: window.location.pathname }); });
}
