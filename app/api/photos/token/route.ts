import { getEnv } from "@/lib/env";
import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { preparePhoto } from "@/lib/photos/complete";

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

export async function POST(request: Request) {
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
