import { notificationCopy as copy } from "../../../../../lib/copy/notifications";
import { logEvent } from "../../../../../lib/log";
import { boundedBody, privateMailHeaders } from "../../../../../lib/email/http";
import { disablePreference, preferenceExists } from "../../../../../lib/notifications/preferences";
import { verifyUnsubscribe } from "../../../../../lib/notifications/unsubscribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string }> };
function response(text: string, status = 200, html = false) {
  return new Response(text, { status, headers: { ...privateMailHeaders, "Content-Type": html ? "text/html; charset=utf-8" : "text/plain; charset=utf-8" } });
}
export async function HEAD() { return new Response(null, { headers: privateMailHeaders }); }
export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const valid = verifyUnsubscribe(token);
  let available = false;
  let unavailable: string = copy.invalid;
  try { available = !!valid && await preferenceExists(valid.preferenceId); }
  catch { unavailable = copy.unavailable; logEvent({ event: "notification.failed", msg: "", reason: "preference_read_failed" }); }
  const form = available ? `<form method="post"><button name="action" value="scope">${copy.stop}</button></form><form method="post"><button name="action" value="all">${copy.stopAll}</button></form>` : `<p>${unavailable}</p><a href="/notifications">${copy.preferencesTitle}</a>`;
  return response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences · Realti</title><style>body{font:16px/1.5 system-ui;color:#222;background:#fff;margin:24px auto;padding:0 16px;max-width:40rem;overflow-wrap:anywhere}button{font:inherit;min-height:44px;margin:8px 0;padding:10px 16px;max-width:100%;white-space:normal}button:focus-visible{outline:3px solid #155e75;outline-offset:3px}</style></head><body><main><h1>Email preferences</h1>${form}</main></body></html>`, 200, true);
}
export async function POST(request: Request, context: Context) {
  const grant = verifyUnsubscribe((await context.params).token);
  if (!grant) return response(copy.invalid, 400);
  let action: string;
  try {
    const bytes = await boundedBody(request, 16 * 1024);
    const form = await new Response(bytes, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    const oneClick = form.getAll("List-Unsubscribe");
    const actions = form.getAll("action");
    if (oneClick.length === 1 && oneClick[0] === "One-Click" && !actions.length) action = "scope";
    else if (!oneClick.length && actions.length === 1 && (actions[0] === "scope" || actions[0] === "all")) action = actions[0];
    else return response(copy.invalid, 400);
  } catch { return response(copy.invalid, 400); }
  try {
    if (!await disablePreference(grant.preferenceId, grant.kinds, action === "all")) return response(copy.invalid, 404);
  }
  catch { return response(copy.unavailable, 503); }
  return response(copy.stopped);
}
