// Shared RLT-30 wire mechanics. This module makes no rate-limit reservations.
export function retrySeconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.ceil(value)) : undefined;
}

export function limitStatus(code: string): 429 | 503 {
  return code === "limit_unavailable" ? 503 : 429;
}

export function limitResponseHeaders(retryAfter?: number, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.delete("content-length");
  responseHeaders.set("cache-control", "no-store");
  if (retryAfter !== undefined) {
    responseHeaders.set("Retry-After", String(retryAfter));
    responseHeaders.set("X-Retry-After", String(retryAfter));
  }
  return responseHeaders;
}
