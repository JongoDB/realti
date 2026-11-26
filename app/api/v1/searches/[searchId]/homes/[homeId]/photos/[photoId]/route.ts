import { photoParamsSchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { readEmptyBody } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";
import { deletePhoto } from "@/lib/photos/complete";

export async function DELETE(request: Request, context: { params: Promise<{ searchId: string; homeId: string; photoId: string }> }) {
  return apiRoute(request, async actor => {
    const params = photoParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId, homeId, photoId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId, ["buyer", "partner"]);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await deletePhoto(access.userId, searchId, homeId, photoId);
    if (result.ok) invalidateHomeDetail(searchId, homeId);
    return result;
  });
}
