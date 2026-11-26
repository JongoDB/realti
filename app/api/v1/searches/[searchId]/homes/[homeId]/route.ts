import { after } from "next/server";
import { homeParamsSchema } from "@/lib/api/v1/homes";
import { apiRoute } from "@/lib/api/v1/transport";
import { deleteHome } from "@/lib/homes/commands";
import { readHomeDetail } from "@/lib/api/v1/home-detail-read";
import { homeRemovalAfter } from "@/lib/photos/remove-home-files";

export const maxDuration = 90;

export async function DELETE(request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) {
  const cleanupAfter = homeRemovalAfter(after);
  return apiRoute(request, async (actorUserId) => {
    const parsed = homeParamsSchema.safeParse(await context.params);
    if (!parsed.success) return { ok: false, code: "validation" } as const;
    return deleteHome(actorUserId, parsed.data.searchId, parsed.data.homeId.toLowerCase(), cleanupAfter);
  });
}

export async function GET(request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) {
  return apiRoute(request, async (actorUserId) => {
    const { searchId, homeId } = await context.params;
    return readHomeDetail(actorUserId, searchId, homeId);
  });
}
