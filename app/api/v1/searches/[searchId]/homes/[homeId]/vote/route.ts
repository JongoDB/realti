import { homeParamsSchema, voteRequestSchema } from "@/lib/api/v1/homes";
import { apiRoute } from "@/lib/api/v1/transport";
import { readApiJson, readEmptyBody } from "@/lib/api/v1/read-json";
import { clearVote, setVote } from "@/lib/homes/collaborate";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";

type Context = { params: Promise<{ searchId: string; homeId: string }> };

export async function PUT(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId) => {
    const params = homeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId } = params.data;
    const access = await admitHomeDetail(actorUserId, searchId, homeId);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const parsed = voteRequestSchema.safeParse(json.ok ? json.value : null);
    if (!parsed.success) return { ok: false, code: "validation", field: parsed.error.issues.some(issue => issue.path[0] === "note") ? "note" : "vote" } as const;
    const result = await setVote(access.userId, searchId, homeId, parsed.data);
    if (!result.ok) return result.code === "validation"
      ? { ...result, field: Object.hasOwn(parsed.data, "note") ? "note" : "vote" } : result;
    invalidateHomeDetail(searchId, homeId);
    return result;
  });
}

export async function DELETE(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId) => {
    const parsed = homeParamsSchema.safeParse(await context.params);
    if (!parsed.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId } = parsed.data;
    const access = await admitHomeDetail(actorUserId, searchId, homeId);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await clearVote(access.userId, searchId, homeId);
    if (result.ok) invalidateHomeDetail(searchId, homeId);
    return result;
  });
}
