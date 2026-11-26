import { createHash, timingSafeEqual } from "node:crypto";
import { Client } from "pg";
import { getEnv } from "../../../../lib/env";
import { logEvent } from "../../../../lib/log";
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
  if (!liveFirecrawl(env).enabled) return reply("disabled", 200);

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
      }, { status: outcome.code === "retry" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
    } finally {
      await db.end();
    }
  } catch (error) {
    // Keep only a built-in class and fixed code; never pass the thrown value,
    // its message, stack, causes, or provider response to a diagnostic sink.
    const name = [TypeError, RangeError, ReferenceError, SyntaxError, URIError, EvalError, AggregateError]
      .find(type => error instanceof type)?.name ?? "Error";
    await logEvent({ event: "rules.ingestion_failed", level: "error", msg: "rules ingestion failed", code: "ingestion_failed", error: { name, code: "ingestion_failed" } });
    return reply("retry", 503);
  }
}
