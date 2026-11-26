import { renameSearchRequestSchema, searchesParamsSchema } from "@/lib/api/v1/searches";
import { apiRoute } from "@/lib/api/v1/transport";
import { readApiJson } from "@/lib/api/v1/read-json";
import { requireMember } from "@/lib/authz";
import { renameSearch } from "@/lib/members";
import { invalidateSearchMutation } from "@/lib/searches/invalidation";

export async function PATCH(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actorUserId => {
    const params = searchesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId } = params.data;
    const access = await requireMember(actorUserId, searchId, ["buyer"]);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const body = renameSearchRequestSchema.safeParse(json.ok ? json.value : null);
    if (!body.success) return { ok: false, code: "validation", field: "name" } as const;
    const result = await renameSearch(actorUserId, searchId, body.data.name);
    if (!result.ok) return result.code === "validation" ? { ...result, field: "name" } : result;
    invalidateSearchMutation(searchId, "rename");
    return { ok: true } as const;
  });
}
