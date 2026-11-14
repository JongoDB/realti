import { appVersion, appCommit, nativeApi, minAppBuild } from "@/lib/version";

export function GET() {
  return Response.json(
    { appVersion, appCommit, nativeApi, minAppBuild },
    { headers: { "cache-control": "no-store" } },
  );
}
