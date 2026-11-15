import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export function GET() {
  const team = getEnv().APPLE_TEAM_ID;
  // No association until the owner supplies a valid App ID prefix.
  if (!team) return Response.json({}, { status: 404 });
  const app = `${team}.com.jongodb.realti`;
  return Response.json({
    applinks: { details: [{ appIDs: [app], components: [{ "/": "/app/*" }, { "/": "/s/*" }, { "/": "/invite/*" }] }] },
    webcredentials: { apps: [app] },
  }, { headers: { "cache-control": "public, max-age=3600" } });
}
