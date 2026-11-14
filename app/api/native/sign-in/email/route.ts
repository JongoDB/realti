import { requestMagicLink } from "@/lib/auth";
import { authOrigin } from "@/lib/native/auth-callbacks";
import { nativeNoStore, nativeRequestGuard } from "@/lib/native/request-guard";

export async function POST(request: Request) {
  const refused = nativeRequestGuard(request);
  if (refused) return refused;
  const body = await request.json().catch(() => null);
  if (typeof body?.email !== "string") {
    return Response.json({ ok: false, code: "validation" }, { status: 400, headers: nativeNoStore });
  }
  const result = await requestMagicLink({
    email: body.email, origin: authOrigin(), callbackUrl: "/", errorToLogin: true,
    headers: request.headers, metadata: { client: "app" },
  });
  return Response.json(result, { status: result.ok ? 200 : result.code === "no_access" ? 403 : 400, headers: nativeNoStore });
}
