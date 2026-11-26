import { homeDetailParamsSchema, completePhotoRequestSchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { completePhoto } from "@/lib/photos/complete";

export async function POST(request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) {
  return apiRoute(request, async actor => {
    const params = homeDetailParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId, homeId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId, ["buyer", "partner"]);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    if (!json.ok) return { ok: false, code: "validation" } as const;
    const body = completePhotoRequestSchema.safeParse(json.value);
    if (!body.success) return { ok: false, code: "validation" } as const;
    return completePhoto(access.userId, searchId, homeId, body.data.storageKey);
  });
}
