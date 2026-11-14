export const nativeNoStore = { "cache-control": "no-store" };

export function nativeRequestGuard(request: Request): Response | null {
  if (!request.headers.get("X-Realti-App")?.trim() || request.headers.has("origin")) {
    return Response.json({ ok: false, code: "forbidden" }, { status: 403, headers: nativeNoStore });
  }
  return null;
}
