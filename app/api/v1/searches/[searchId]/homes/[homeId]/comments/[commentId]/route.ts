import { commentParamsSchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { readEmptyBody } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { deleteComment } from "@/lib/homes/collaborate";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";

export async function DELETE(request: Request, context: { params: Promise<{ searchId: string; homeId: string; commentId: string }> }) {
  return apiRoute(request, async actor => {
    const params = commentParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId, commentId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await deleteComment(access.userId, searchId, homeId, commentId);
    if (!result.ok) return result;
    invalidateHomeDetail(searchId, homeId);
    return { ok: true, commentId: result.commentId } as const;
  });
}
