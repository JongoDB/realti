import { isAPIError } from "better-auth/api";
import { getAuth } from "@/lib/auth";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { authOrigin } from "@/lib/native/auth-callbacks";
import { nativeNoStore, nativeRequestGuard } from "@/lib/native/request-guard";

export async function POST(request: Request) {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  const auth = getAuth();
  if (!await auth.api.getSession({ headers: request.headers })) {
    return Response.json({ ok: false, code: "unauthenticated" }, { status: 401, headers: nativeNoStore });
  }
  try {
    const result = await auth.api.generateOneTimeToken({ headers: request.headers, returnHeaders: true });
    const response = Response.json(result.response, { headers: nativeNoStore });
    for (const cookie of result.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    if (!isAPIError(error) || error.statusCode !== 401) throw error;
    return Response.json({ ok: false, code: "unauthenticated" }, { status: 401, headers: nativeNoStore });
  }
}

export async function GET(request: Request) {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  const to = acceptedCallbackUrl(new URL(request.url).searchParams.get("to"), authOrigin());
  const failed = () => new Response(null, { status: 303, headers: { ...nativeNoStore, location: `/login?callbackUrl=${encodeURIComponent(to)}` } });
  const token = request.headers.get("X-Realti-Handoff");
  if (!token) return failed();
  try {
    const result = await getAuth().api.verifyOneTimeToken({ body: { token }, headers: request.headers, returnHeaders: true });
    const response = new Response(null, { status: 303, headers: { ...nativeNoStore, location: to } });
    for (const cookie of result.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return failed();
  }
}
