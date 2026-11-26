import { after } from "next/server";
import { homesListQuerySchema, homesParamsSchema, removeHomesRequestSchema } from "@/lib/api/v1/homes";
import { readHomesList } from "@/lib/api/v1/homes-list";
import { apiRoute } from "@/lib/api/v1/transport";
import { deleteHomes } from "@/lib/homes/commands";
import { homeRemovalAfter } from "@/lib/photos/remove-home-files";

export const maxDuration = 90;

export async function GET(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actorUserId => {
    const params = homesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" };
    const search = new URL(request.url).searchParams;
    const query = homesListQuerySchema.parse(Object.fromEntries(
      [...new Set(search.keys())].map(key => [key, search.getAll(key)]),
    ));
    return readHomesList(actorUserId, params.data.searchId, query);
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actorUserId => {
    const params = homesParamsSchema.safeParse(await context.params);
    const body = removeHomesRequestSchema.safeParse(await request.json().catch(() => null));
    if (!params.success || !body.success) return { ok: false, code: "validation" } as const;
    return deleteHomes(actorUserId, params.data.searchId, body.data.homeIds, homeRemovalAfter(after));
  });
}
