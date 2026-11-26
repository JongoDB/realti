import { homeParamsSchema, voteRequestSchema } from "@/lib/api/v1/homes";
import { apiRoute } from "@/lib/api/v1/transport";
import { readApiJson } from "@/lib/api/v1/read-json";
import { clearVote, setVote } from "@/lib/homes/collaborate";

type Context = { params: Promise<{ searchId: string; homeId: string }> };

export async function PUT(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId) => {
    const params = homeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId } = params.data;
    const json = await readApiJson(request);
    const parsed = voteRequestSchema.safeParse(json.ok ? json.value : null);
    if (!parsed.success) return { ok: false, code: "validation", field: "vote" } as const;
    return setVote(actorUserId, searchId, homeId, parsed.data);
  });
}

export async function DELETE(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId) => {
    const parsed = homeParamsSchema.safeParse(await context.params);
    if (!parsed.success) return { ok: false, code: "validation" } as const;
    return clearVote(actorUserId, parsed.data.searchId, parsed.data.homeId);
  });
}
