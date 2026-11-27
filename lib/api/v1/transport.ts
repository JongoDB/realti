import "server-only";
import { getAuth } from "../../auth";
import { authLimitFailure } from "../../auth-limits";
import type { ErrorCode } from "../../errors";
import { limitResponseHeaders, limitStatus, retrySeconds } from "../../limit-response";
import { authHttpLimit } from "../../limits";
import { logEvent } from "../../log";
import { nativeNoStore, nativeRequestGuard } from "../../native/request-guard";
import { isPgUuid } from "../../data-rights/uuid";

type ApiCommandFailure = { ok: false; code: ErrorCode; field?: string; retryAfter?: number; homeId?: string; href?: string };
type ApiCommandResult = { ok: true } | ApiCommandFailure;
type ApiRouteOptions = { duplicateHome?: boolean };
export type ApiSessionContext = { sessionCreatedAt: Date };

const statusByCode: Record<ErrorCode, number> = {
  server_error: 500,
  validation: 400,
  not_found: 404,
  unauthenticated: 401,
  forbidden: 403,
  illegal_transition: 409,
  stale_step: 409,
  step_read_only: 409,
  generated_step_requires_removal: 409,
  intake_unreadable: 500,
  date_ineligible: 409,
  date_review_required: 409,
  date_unresolved: 409,
  stale_proposal: 409,
  stale_review: 409,
  immutable: 409,
  invalid_url: 400,
  https_required: 400,
  host_not_allowed: 400,
  duplicate_home: 409,
  home_cap: 409,
  photo_type: 400,
  photo_too_large: 400,
  photo_cap: 409,
  invite_revoked: 409,
  invite_expired: 409,
  invite_email_mismatch: 403,
  invite_rate: limitStatus("invite_rate"),
  already_member: 409,
  role_cap: 409,
  search_cap: 409,
  reauth_required: 401,
  confirmation_mismatch: 400,
  deletion_disabled: 409,
  undone: 409,
  deletion_too_late: 409,
  offer_open_exists: 409,
  deal_open_exists: 409,
  offer_history_exists: 409,
  remove_failed: 500,
  criterion_cap: 409,
  comment_rate: limitStatus("comment_rate"),
  code_invalid: 400,
  code_expired: 400,
  passkey_unknown: 400,
  passkey_failed: 400,
  no_access: 403,
  auth_rate: limitStatus("auth_rate"),
  email_rate: limitStatus("email_rate"),
  listing_read_rate: limitStatus("listing_read_rate"),
  limit_unavailable: limitStatus("limit_unavailable"),
};

function failureResponse(failure: ApiCommandFailure, options: ApiRouteOptions = {}): Response {
  const mappedStatus = Object.hasOwn(statusByCode, failure.code) ? statusByCode[failure.code] : undefined;
  const code = mappedStatus === undefined ? "server_error" : failure.code;
  const field = mappedStatus === undefined ? undefined : failure.field;
  const status = mappedStatus ?? 500;
  const limited = status === 429 || status === 503;
  const headers = limited
    ? limitResponseHeaders(retrySeconds(failure.retryAfter) ?? authHttpLimit.window)
    : nativeNoStore;
  if (code === "duplicate_home" && options.duplicateHome) {
    const target = typeof failure.href === "string" ? /^\/s\/([^/]+)\/homes\/([^/]+)$/.exec(failure.href) : null;
    if (!isPgUuid(failure.homeId) || !target || !isPgUuid(target[1]) || target[2] !== failure.homeId) {
      return Response.json({ ok: false, code: "server_error" }, { status: 500, headers: nativeNoStore });
    }
    return Response.json({ ok: false, code, homeId: failure.homeId, href: failure.href }, { status, headers });
  }
  return Response.json({ ok: false, code, ...(field === undefined ? {} : { field }) }, { status, headers });
}

export async function apiRoute<T extends ApiCommandResult>(
  request: Request,
  work: (actorUserId: string | null, context: ApiSessionContext) => T | Promise<T>,
  options: ApiRouteOptions = {},
): Promise<Response> {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  try {
    const session = await getAuth().api.getSession({ headers: request.headers });
    if (!session) return failureResponse({ ok: false, code: "unauthenticated" });
    const result = await work(session.user.id, { sessionCreatedAt: session.session.createdAt });
    if (!result.ok) return failureResponse(result, options);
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
