import { APIError, isAPIError } from "better-auth/api";
import { signInCopy } from "./copy/rest";
import { authLimitCode } from "./native/sign-in-errors";
import { LimitStorageError, type LimitFailure } from "./rate-limits";
import { authHttpLimit } from "./limits";

export type AuthLimitFailure = Omit<LimitFailure, "code"> & {
  code: "auth_rate" | "email_rate" | "limit_unavailable";
};

function retrySeconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.ceil(value)) : undefined;
}

export function authLimitFailure(error: unknown): AuthLimitFailure | null {
  if (error instanceof LimitStorageError) return { ok: false, code: "limit_unavailable" };
  if (!isAPIError(error)) return null;
  const code = authLimitCode(error.body?.code);
  if (!code) return null;
  const retryAfter = retrySeconds(error.body?.retryAfter);
  return { ok: false, code, ...(retryAfter === undefined ? {} : { retryAfter }) };
}

export function authLimitMessage(failure: AuthLimitFailure) {
  if (failure.code === "limit_unavailable") return signInCopy.limitUnavailable;
  return failure.code === "email_rate" ? signInCopy.emailRate(failure.retryAfter ?? 60) : signInCopy.authRate(failure.retryAfter ?? 60);
}

export function authLimitError(failure: AuthLimitFailure, cause?: unknown) {
  const error = new APIError(failure.code === "limit_unavailable" ? "SERVICE_UNAVAILABLE" : "TOO_MANY_REQUESTS", {
    code: failure.code, message: authLimitMessage(failure),
    ...(failure.retryAfter === undefined ? {} : { retryAfter: failure.retryAfter }),
  }, failure.retryAfter === undefined ? {} : {
    "Retry-After": String(failure.retryAfter), "X-Retry-After": String(failure.retryAfter),
  });
  // APIError.body is serialized verbatim to HTTP. Keep operational causes off that body.
  if (cause !== undefined) Object.defineProperty(error, "cause", { value: cause, configurable: true });
  return error;
}

export function authLimitResponse(failure: AuthLimitFailure, headers?: HeadersInit, document = false) {
  const responseHeaders = new Headers(headers);
  responseHeaders.delete("content-length");
  responseHeaders.set("cache-control", "no-store");
  if (failure.retryAfter !== undefined) {
    responseHeaders.set("Retry-After", String(failure.retryAfter));
    responseHeaders.set("X-Retry-After", String(failure.retryAfter));
  }
  const status = failure.code === "limit_unavailable" ? 503 : 429;
  const message = authLimitMessage(failure);
  if (document) {
    responseHeaders.set("content-type", "text/html; charset=utf-8");
    // Only fixed application copy enters this document; never reflect the request URL.
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${signInCopy.title}</title></head><body><main><h1>${signInCopy.title}</h1><p>${message}</p><a href="/login">${signInCopy.rateBack}</a></main></body></html>`, { status, headers: responseHeaders });
  }
  return Response.json({ ...failure, message }, { status, headers: responseHeaders });
}

export async function adaptAuthLimitResponse(request: Request, response: Response) {
  if (response.status !== 429 && response.status !== 503) return response;
  const body = await response.clone().json().catch(() => null);
  const code = authLimitCode(body?.code) ?? (response.status === 429 ? "auth_rate" : null);
  if (!code) return response;
  const headerRetry = response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
  const retryAfter = retrySeconds(body?.retryAfter) ?? (headerRetry === null ? undefined : retrySeconds(Number(headerRetry))) ??
    (code === "limit_unavailable" ? undefined : authHttpLimit.window);
  const failure: AuthLimitFailure = { ok: false, code, ...(retryAfter === undefined ? {} : { retryAfter }) };
  const document = new URL(request.url).pathname === "/api/auth/magic-link/verify" &&
    (request.headers.get("sec-fetch-mode") === "navigate" || request.headers.get("sec-fetch-dest") === "document" || request.headers.get("accept")?.includes("text/html") === true);
  return authLimitResponse(failure, response.headers, document);
}
