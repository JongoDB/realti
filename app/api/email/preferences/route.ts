import { z } from "zod";
import { getSession } from "../../../../lib/auth";
import { boundedBody, privateMailHeaders } from "../../../../lib/email/http";
import { mailOrigin } from "../../../../lib/email/config";
import { savePreferences, stopOptionalEmail, resumeOptionalEmail, preferenceInput } from "../../../../lib/notifications/preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), searchId: z.uuid(), preferences: preferenceInput }),
  z.strictObject({ action: z.literal("stop_all") }), z.strictObject({ action: z.literal("resume") }),
]);
const reply = (status: number, code: string) => Response.json({ code }, { status, headers: privateMailHeaders });
export async function POST(request: Request) {
  try { if (request.headers.get("origin") !== mailOrigin()) return reply(403, "forbidden"); }
  catch { return reply(503, "unavailable"); }
  try {
    const session = await getSession();
    if (!session) return reply(401, "unauthenticated");
    let parsed: ReturnType<typeof input.safeParse>;
    try { parsed = input.safeParse(JSON.parse(new TextDecoder().decode(await boundedBody(request, 16 * 1024)))); }
    catch { return reply(400, "validation"); }
    if (!parsed.success) return reply(400, "validation");
    const value = parsed.data;
    if (value.action === "stop_all") await stopOptionalEmail(session.user.id);
    else if (value.action === "resume") await resumeOptionalEmail(session.user.id);
    else {
      const result = await savePreferences(session.user.id, value.searchId, value.preferences);
      if (!result.ok) return reply(result.code === "not_found" ? 404 : 403, result.code);
    }
    return reply(200, "saved");
  } catch { return reply(503, "unavailable"); }
}
