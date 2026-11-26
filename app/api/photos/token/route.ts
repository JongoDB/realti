import { getEnv } from "@/lib/env";
import { getAuth, getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { preparePhoto } from "@/lib/photos/complete";
import { nativePhotoTokenRequestSchema } from "@/lib/api/v1/home-detail";
import { readApiJson } from "@/lib/api/v1/read-json";
import { nativeNoStore, nativeRequestGuard } from "@/lib/native/request-guard";
import { authLimitFailure } from "@/lib/auth-limits";
import { limitResponseHeaders, limitStatus, retrySeconds } from "@/lib/limit-response";
import { authHttpLimit } from "@/lib/limits";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function allowedOrigin(request: Request, configuredOrigin: string) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const allowed = new URL(configuredOrigin);
    return new URL(origin).origin === allowed.origin;
  } catch {
    return false;
  }
}

async function nativeToken(request: Request): Promise<Response> {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  const failure = (code: string, status: number) => Response.json({ ok: false, code }, { status, headers: nativeNoStore });
  let env: ReturnType<typeof getEnv>;
  try { env = getEnv(); }
  catch {
    logEvent({ level: "error", event: "blob.failed", code: "configuration_invalid", msg: "photo configuration invalid" });
    return failure("configuration_invalid", 500);
  }
  try {
    const session = await getAuth().api.getSession({ headers: request.headers });
    if (!session) return failure("unauthenticated", 401);
    const json = await readApiJson(request);
    if (!json.ok) return failure("validation", 400);
    const body = nativePhotoTokenRequestSchema.safeParse(json.value);
    if (!body.success) return failure("validation", 400);
    const { searchId, homeId, contentType, byteSize } = body.data;
    const prepared = await preparePhoto(session.user.id, searchId, homeId, { contentType, byteSize });
    if (!prepared.ok) {
      const status = prepared.code === "not_found" ? 404 : prepared.code === "forbidden" ? 403 : prepared.code === "photo_cap" ? 409 : 400;
      return failure(prepared.code, status);
    }
    if (!env.BLOB_READ_WRITE_TOKEN) return Response.json(prepared, { headers: nativeNoStore });
    const { generateClientTokenFromReadWriteToken } = await import("@vercel/blob/client");
    const clientToken = await generateClientTokenFromReadWriteToken({
      token: env.BLOB_READ_WRITE_TOKEN,
      pathname: prepared.storageKey,
      maximumSizeInBytes: byteSize,
      allowedContentTypes: [contentType],
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return Response.json({ ...prepared, clientToken }, { headers: nativeNoStore });
  } catch (error) {
    const limited = authLimitFailure(error);
    if (limited) return Response.json({ ok: false, code: limited.code }, {
      status: limitStatus(limited.code), headers: limitResponseHeaders(retrySeconds(limited.retryAfter) ?? authHttpLimit.window),
    });
    // Signing failures can contain the private token and object key. Neither
    // the exception nor its cause belongs in telemetry or the wire response.
    logEvent({ level: "error", event: "blob.failed", code: "server_error", msg: "photo token failed" });
    return failure("server_error", 500);
  }
}

export async function POST(request: Request) {
  if (request.headers.has("X-Realti-App")) return nativeToken(request);
  let env: ReturnType<typeof getEnv>;
  try { env = getEnv(); }
  catch {
    logEvent({ level: "error", event: "blob.failed", code: "configuration_invalid", msg: "photo configuration invalid" });
    return Response.json({ ok: false, code: "configuration_invalid" }, { status: 500 });
  }
  if (!allowedOrigin(request, env.BETTER_AUTH_URL)) return Response.json({ ok: false, code: "forbidden" }, { status: 403 });
  const session = await getSession();
  if (!session) return Response.json({ ok: false, code: "unauthenticated" }, { status: 401 });
  let body: { searchId?: unknown; homeId?: unknown; contentType?: unknown; byteSize?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, code: "validation" }, { status: 400 });
  }
  const searchId = typeof body.searchId === "string" ? body.searchId : "";
  const homeId = typeof body.homeId === "string" ? body.homeId : "";
  if (!uuidPattern.test(searchId) || !uuidPattern.test(homeId)) {
    return Response.json({ ok: false, code: "not_found" }, { status: 404 });
  }
  const contentType = typeof body.contentType === "string" ? body.contentType : "";
  const byteSize = typeof body.byteSize === "number" ? body.byteSize : Number.NaN;
  const prepared = await preparePhoto(session.user.id, searchId, homeId, { contentType, byteSize });
  if (!prepared.ok) {
    const status =
      prepared.code === "not_found" ? 404 : prepared.code === "forbidden" ? 403 : prepared.code === "photo_cap" ? 409 : 400;
    return Response.json(prepared, { status });
  }
  const token = env.BLOB_READ_WRITE_TOKEN;
  if (!token) return Response.json(prepared);
  const { generateClientTokenFromReadWriteToken } = await import("@vercel/blob/client");
  const clientToken = await generateClientTokenFromReadWriteToken({
    token,
    pathname: prepared.storageKey,
    maximumSizeInBytes: byteSize,
    allowedContentTypes: [contentType],
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return Response.json({ ...prepared, clientToken });
}
