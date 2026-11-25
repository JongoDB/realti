import { createHash, timingSafeEqual } from "node:crypto";
import { logEvent } from "../../../../lib/log";
import { runDataRightsWorker } from "../../../../lib/data-rights/worker";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";
const reply = (code: string, status: number) => Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });

// Next otherwise derives HEAD from GET; passive HEAD must never run erasure.
export function HEAD() { return new Response(null, { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } }); }
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return reply("unavailable", 503);
  const hash = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`))) return reply("unauthorized", 401);
  try {
    const outcome = await runDataRightsWorker({ origin: new URL(request.url).origin });
    if (outcome.code === "disabled") return reply("disabled", 503);
    if (outcome.code === "configuration") return reply("configuration", 503);
    if (outcome.code === "busy") return reply("busy", 200);
    if (outcome.code === "inventory") {
      await logEvent({ level: "error",event: "data_rights.failed",code: "inventory",count: outcome.quarantined ?? undefined,msg: "Data rights inventory quarantined" });
      return Response.json({ code: "inventory",quarantined: outcome.quarantined },{ status: 503,headers: { "Cache-Control": "no-store" } });
    }
    if (outcome.code !== "ok") return Response.json({ code: "retry",quarantined: outcome.quarantined },{ status: 503,headers: { "Cache-Control": "no-store" } });
    return Response.json({ code: "ok", pages: outcome.pages, rows: outcome.rows, erased: outcome.erased,quarantined: outcome.quarantined }, { headers: { "Cache-Control": "no-store" } });
  } catch { return reply("retry", 503); }
}
