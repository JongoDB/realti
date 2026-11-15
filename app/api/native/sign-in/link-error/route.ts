import { signInLinkError } from "@/lib/native/sign-in-errors";
import { nativeNoStore } from "@/lib/native/request-guard";

// Read only: Better Auth redirects failed native link verification here.
export function GET(request: Request) {
  return Response.json({ ok: false, code: signInLinkError(new URL(request.url).searchParams.get("error")) }, { headers: nativeNoStore });
}
