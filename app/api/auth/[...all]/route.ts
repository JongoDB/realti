import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { adaptAuthLimitResponse, authLimitFailure, authLimitResponse } from "@/lib/auth-limits";
import { logEvent } from "@/lib/log";

type Handler = (request: Request) => Promise<Response>;

async function handle(request: Request, method: "GET" | "POST") {
  try {
    const handler: Handler = toNextJsHandler(getAuth())[method];
    return await adaptAuthLimitResponse(request, await handler(request));
  } catch (error) {
    const failure = authLimitFailure(error);
    if (!failure) throw error;
    if (failure.code === "limit_unavailable") await logEvent({ error, level: "error", msg: "auth limit storage unavailable", event: "auth.failed" });
    return adaptAuthLimitResponse(request, authLimitResponse(failure));
  }
}

export function GET(request: Request) { return handle(request, "GET"); }
export function POST(request: Request) {
  return handle(request, "POST");
}
