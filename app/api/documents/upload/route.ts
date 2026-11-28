import { getSession } from "@/lib/auth";
import { authorizeDocumentToken, recordDocumentUploadCompleted } from "@/lib/documents/uploads";
import { documentStoreToken } from "@/lib/documents/store";
import { getEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";

// docs/specs/documents.md § Upload and refusal › Direct upload and verification, steps 2–3
// (RLT-60a-1). Two kinds of request reach this route through @vercel/blob/client handleUpload:
//  - the browser asking for a client token: same origin, signed in, and authorized by
//    authorizeDocumentToken for one exact path;
//  - the provider's completion callback: the SDK verifies its signature before
//    recordDocumentUploadCompleted runs, and that needs no browser session.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const noStore = { "cache-control": "private, no-store, max-age=0" };
const maxControlBytes = 16 * 1024;

class TokenRefused extends Error {
  constructor(readonly code: string) { super(code); }
}
const statusFor: Record<string, number> = { unauthenticated: 401, not_found: 404, validation: 400, multipart_refused: 400, uploads_off: 409, forbidden: 403, uploads_unconfirmed: 429, file_service_unavailable: 503 };

function sameOrigin(request: Request, configured: string) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(configured).origin; } catch { return false; }
}

export async function POST(request: Request) {
  let env: ReturnType<typeof getEnv>;
  try { env = getEnv(); }
  catch {
    logEvent({ level: "error", event: "blob.failed", code: "configuration_invalid", msg: "document configuration invalid" });
    return Response.json({ ok: false, code: "configuration_invalid" }, { status: 500, headers: noStore });
  }
  const token = documentStoreToken();
  if (!token) return Response.json({ ok: false, code: "file_service_unavailable" }, { status: 503, headers: noStore });

  const raw = await request.text();
  if (raw.length > maxControlBytes) return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore });
  let body: { type?: unknown };
  try { body = JSON.parse(raw) as { type?: unknown }; }
  catch { return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore }); }

  let actor: string | null = null;
  if (body.type === "blob.generate-client-token") {
    if (!sameOrigin(request, env.BETTER_AUTH_URL)) return Response.json({ ok: false, code: "forbidden" }, { status: 403, headers: noStore });
    actor = (await getSession())?.user.id ?? null;
    if (!actor) return Response.json({ ok: false, code: "unauthenticated" }, { status: 401, headers: noStore });
  } else if (body.type !== "blob.upload-completed") {
    return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore });
  }

  try {
    const { handleUpload } = await import("@vercel/blob/client");
    // The SDK reads the signature over the exact raw body, so hand it a request with that body.
    const replay = new Request(request.url, { method: "POST", headers: request.headers, body: raw });
    const result = await handleUpload({
      token,
      request: replay,
      body: body as Parameters<typeof handleUpload>[0]["body"],
      onBeforeGenerateToken: async (pathname, clientPayload, multipart) => {
        const decision = await authorizeDocumentToken(actor, pathname, clientPayload, multipart);
        if (!decision.ok) throw new TokenRefused(decision.code);
        return decision.options;
      },
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        await recordDocumentUploadCompleted({ pathname: blob.pathname, tokenPayload });
      },
    });
    return Response.json(result, { headers: noStore });
  } catch (error) {
    if (error instanceof TokenRefused) return Response.json({ ok: false, code: error.code }, { status: statusFor[error.code] ?? 400, headers: noStore });
    // SDK errors can carry the token, path or provider body: log a static code only.
    logEvent({ level: "warn", event: "blob.failed", code: "document_upload_refused", msg: "document upload control refused" });
    return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore });
  }
}
