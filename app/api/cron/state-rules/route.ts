import { createHash, timingSafeEqual } from "node:crypto";
import { Client } from "pg";
import { getEnv } from "../../../../lib/env";
import { liveFirecrawl } from "../../../../lib/state-rules/jobs";

export const runtime = "nodejs";
export const maxDuration = 180;
export const dynamic = "force-dynamic";

const reply = (code: string, status: number) => Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });

// Next derives HEAD from GET otherwise; passive probes must not schedule work.
export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const env = process.env;
  if (env.VERCEL_ENV !== "production") return reply("unavailable", 503);
  const secret = env.CRON_SECRET;
  if (!secret?.trim()) return reply("unavailable", 503);
  const hash = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${secret}`))) return reply("unauthorized", 401);
  if (!liveFirecrawl(env).enabled) return reply("disabled", 503);

  try {
    const [{ runSourceRecrawlBatch }, { FirecrawlSourceIngestor }, { createPreflight }] = await Promise.all([
      import("../../../../lib/state-rules/recrawl"),
      import("../../../../lib/state-rules/providers/firecrawl"),
      import("../../../../lib/state-rules/source-preflight"),
    ]);
    const db = new Client({ connectionString: getEnv().DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 35000 });
    try {
      await db.connect();
      const outcome = await runSourceRecrawlBatch(db, {
        now: new Date(), env, ingestor: new FirecrawlSourceIngestor(env), preflight: createPreflight(),
      });
      return Response.json({
        code: outcome.code, attempted: outcome.attempted, succeeded: outcome.succeeded,
        postponed: outcome.postponed, failed: outcome.failed,
      }, { status: outcome.code === "ok" || outcome.code === "busy" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
    } finally {
      await db.end();
    }
  } catch {
    return reply("retry", 503);
  }
}
