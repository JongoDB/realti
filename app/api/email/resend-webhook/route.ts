import { Resend } from "resend";
import { boundedBody, privateMailHeaders } from "../../../../lib/email/http";
import { projectMailWebhook } from "../../../../lib/email/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function reply(status: number) { return new Response(null, { status, headers: privateMailHeaders }); }
export async function POST(request: Request) {
  let body: Uint8Array;
  try { body = await boundedBody(request, 256 * 1024); }
  catch { return reply(413); }
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  if (!secret || !id || id.length > 200 || !timestamp || !signature) return reply(400);
  let verified: unknown;
  try {
    // The SDK verifies raw bytes before JSON projection and makes no API request.
    verified = new Resend("webhook-verification-only").webhooks.verify({ payload: new TextDecoder("utf-8", { fatal: true }).decode(body), headers: { id, timestamp, signature }, webhookSecret: secret });
  } catch { return reply(400); }
  try { await projectMailWebhook(id, verified); }
  catch { return reply(503); }
  return reply(200);
}
