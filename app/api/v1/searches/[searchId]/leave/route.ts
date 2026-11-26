import { searchesParamsSchema } from "@/lib/api/v1/searches";
import { apiRoute } from "@/lib/api/v1/transport";
import { readEmptyBody } from "@/lib/api/v1/read-json";
import { requireMember } from "@/lib/authz";
import { leaveSearch } from "@/lib/members";
import { invalidateSearchMutation } from "@/lib/searches/invalidation";

export async function POST(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actorUserId => {
    const params = searchesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId } = params.data;
    const access = await requireMember(actorUserId, searchId, ["partner", "family", "realtor"]);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await leaveSearch(actorUserId, searchId);
    if (!result.ok) return result;
    invalidateSearchMutation(searchId, "leave");
    return { ok: true, href: "/?left=1" } as const;
  });
}
