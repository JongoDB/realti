import { createHash, timingSafeEqual } from "node:crypto";
import { runNotificationWorker } from "../../../../lib/notifications/worker";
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
  if (process.env.VERCEL_ENV !== "production" || process.env.NOTIFY_SEND_ENABLED !== "true") return reply("disabled", 503);
  try {
    const result = await runNotificationWorker();
    return Response.json(result, { status: result.code === "disabled" ? 503 : 200, headers });
  } catch (error) {
    const failure = serializeError(error)?.nodes[0];
    const code = failure?.code ?? "unknown";
    // The logger and monitoring receive only the allowlisted root class/code.
    // Never pass the provider/SQL exception, its message, stack or cause graph.
    await logEvent({ event: "notification.failed", msg: "", code, error: { name: failure?.type ?? "Error", code } });
    return reply("retry", 500);
  }
}
