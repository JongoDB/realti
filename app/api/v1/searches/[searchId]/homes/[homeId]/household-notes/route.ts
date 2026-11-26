import { homeDetailParamsSchema, householdNoteBodySchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { addHouseholdNote } from "@/lib/homes/collaborate";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";

export async function POST(request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) {
  return apiRoute(request, async actor => {
    const params = homeDetailParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId, ["buyer", "partner"], true);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const body = householdNoteBodySchema.safeParse(json.ok ? json.value : null);
    if (!body.success) return { ok: false, code: "validation", field: "body" } as const;
    const result = await addHouseholdNote(access.userId, searchId, homeId, body.data.body);
    if (!result.ok) return result.code === "validation" ? { ...result, field: "body" } : result;
    invalidateHomeDetail(searchId, homeId);
    return { ok: true, noteId: result.noteId } as const;
  });
}
