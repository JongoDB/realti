import "server-only";
import { getAuth } from "../../auth";
import { authLimitFailure } from "../../auth-limits";
import type { ErrorCode } from "../../errors";
import { limitResponseHeaders, limitStatus, retrySeconds } from "../../limit-response";
import { authHttpLimit } from "../../limits";
import { logEvent } from "../../log";
import { nativeNoStore, nativeRequestGuard } from "../../native/request-guard";

type ApiCommandFailure = { ok: false; code: ErrorCode; field?: string; retryAfter?: number };
type ApiCommandResult = { ok: true } | ApiCommandFailure;

function failureResponse(failure: ApiCommandFailure): Response {
  const { code, field } = failure;
  const limited = code === "auth_rate" || code === "email_rate" || code === "listing_read_rate" ||
    code === "invite_rate" || code === "comment_rate" || code === "limit_unavailable";
  const status = limited ? limitStatus(code)
    : code === "validation" ? 400
    : code === "unauthenticated" ? 401
    : code === "forbidden" ? 403
    : code === "not_found" ? 404
    : code === "remove_failed" || code === "server_error" ? 500 : 409;
  const headers = limited
    ? limitResponseHeaders(retrySeconds(failure.retryAfter) ?? authHttpLimit.window)
    : nativeNoStore;
  return Response.json({ ok: false, code, ...(field === undefined ? {} : { field }) }, { status, headers });
}

export async function apiRoute<T extends ApiCommandResult>(
  request: Request,
  work: (actorUserId: string | null) => T | Promise<T>,
): Promise<Response> {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  try {
    const session = await getAuth().api.getSession({ headers: request.headers });
    if (!session) return failureResponse({ ok: false, code: "unauthenticated" });
    const result = await work(session.user.id);
    if (!result.ok) return failureResponse(result);
    const { ok, ...data } = result;
    void ok;
    return Response.json({ ok: true, data }, { headers: nativeNoStore });
  } catch (error) {
    const limited = authLimitFailure(error);
    if (limited) {
      if (limited.code === "limit_unavailable") {
        await logEvent({ level: "error", event: "limit.failed", msg: "Limit storage failed", code: limited.code, error, route: request.url });
      }
      return failureResponse(limited);
    }
    // The shared logger retains only sanitized error nodes and a known route template.
    // Headers, request bodies and exception text never enter the wire response or report.
    await logEvent({ level: "error", event: "api.failed", msg: "API request failed", code: "server_error", error, route: request.url });
    return failureResponse({ ok: false, code: "server_error" });
  }
}
