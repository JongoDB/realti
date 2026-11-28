import { getSession } from "@/lib/auth";
import { rejectionCopy } from "@/lib/copy/documents";
import { completeDocumentUpload } from "@/lib/documents/verify";
import { getEnv } from "@/lib/env";

// docs/specs/documents.md § Direct upload and verification, step 4 (RLT-60a-2): the signed-in
// uploader asks Realti to check what they uploaded. Same origin, a session, and small JSON only.
// Verification has a 45-second budget inside the route's 90 seconds; it never runs in after().
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const noStore = { "cache-control": "private, no-store, max-age=0" };
const status: Record<string, number> = { unauthenticated: 401, not_found: 404, checking: 409, not_ready: 409, upload_expired: 410, file_service_unavailable: 503, rejected: 422, validation: 400, forbidden: 403 };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  let allowed = false;
  try { allowed = !!origin && new URL(origin).origin === new URL(getEnv().BETTER_AUTH_URL).origin; } catch { allowed = false; }
  if (!allowed) return Response.json({ ok: false, code: "forbidden" }, { status: 403, headers: noStore });
  const raw = await request.text();
  if (raw.length > 1024) return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore });
  let body: { searchId?: unknown; uploadId?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore }); }
  if (typeof body.searchId !== "string" || typeof body.uploadId !== "string") return Response.json({ ok: false, code: "validation" }, { status: 400, headers: noStore });
  const actor = (await getSession())?.user.id ?? null;
  const result = await completeDocumentUpload(actor, body.searchId, body.uploadId);
  if (result.ok) return Response.json(result, { headers: noStore });
  const message = result.code === "rejected" ? rejectionCopy(result.reason) : undefined;
  return Response.json({ ...result, ...(message ? { message } : {}) }, { status: status[result.code] ?? 400, headers: noStore });
}
