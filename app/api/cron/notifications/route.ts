import { createHash, timingSafeEqual } from "node:crypto";
import { runNotificationWorker } from "../../../../lib/notifications/worker";
import { runNotificationCapture } from "../../../../lib/notifications/capture-worker";
import { logEvent } from "../../../../lib/log";
import { serializeError } from "../../../../lib/observability/serialize";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const reply = (code: string, status: number) => Response.json({ code }, { status, headers });

// Next automatically derives HEAD from GET unless explicitly overridden.
export function HEAD() { return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } }); }
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return reply("unavailable", 503);
  const hash = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`))) return reply("unauthorized", 401);
  if (process.env.VERCEL_ENV !== "production") return reply("disabled", 503);
  try {
    // Existing time-sensitive reminders precede optional capture work. Even a
    // failed capture lease release cannot block this day's delivery.
    let result: Awaited<ReturnType<typeof runNotificationWorker>> | null = null;
    let mailFailed = false;
    let mailError: unknown;
    if (process.env.NOTIFY_SEND_ENABLED === "true") {
      try { result = await runNotificationWorker(); }
      catch (error) { mailFailed = true; mailError = error; }
    }
    let capture: Awaited<ReturnType<typeof runNotificationCapture>>;
    try { capture = await runNotificationCapture(); }
    catch {
      // Capture has its own retryable work. Its failure must not suppress
      // existing reminder delivery or expose SQL diagnostics to monitoring.
      await logEvent({ event: "notification.failed", msg: "", code: "unknown", error: { name: "Error", code: "unknown" } });
      if (process.env.NOTIFY_SEND_ENABLED !== "true") return reply("retry", 500);
      capture = { code: "deferred", plans: 0, changes: 0, access: 0 };
    }
    if (mailFailed) throw mailError;
    if (process.env.NOTIFY_SEND_ENABLED !== "true") {
      if (capture.code === "disabled") return reply("disabled", 503);
      return Response.json({ code: capture.code === "ok" ? "capture_only" : capture.code,
        capture: { plans: capture.plans, changes: capture.changes, access: capture.access } }, { headers });
    }
    return Response.json(result, { status: result!.code === "disabled" ? 503 : 200, headers });
  } catch (error) {
    const failure = serializeError(error)?.nodes[0];
    const code = failure?.code ?? "unknown";
    // The logger and monitoring receive only the allowlisted root class/code.
    // Never pass the provider/SQL exception, its message, stack or cause graph.
    await logEvent({ event: "notification.failed", msg: "", code, error: { name: failure?.type ?? "Error", code } });
    return reply("retry", 500);
  }
}
