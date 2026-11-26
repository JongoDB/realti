import { householdNoteParamsSchema, householdNoteBodySchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { readApiJson, readEmptyBody } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { deleteHouseholdNote, updateHouseholdNote } from "@/lib/homes/collaborate";
import { invalidateHomeDetail } from "@/lib/homes/invalidation";

type Context = { params: Promise<{ searchId: string; homeId: string; noteId: string }> };
export async function PATCH(request: Request, context: Context) {
  return apiRoute(request, async actor => {
    const params = householdNoteParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId, noteId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId, ["buyer", "partner"], true);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const body = householdNoteBodySchema.safeParse(json.ok ? json.value : null);
    if (!body.success) return { ok: false, code: "validation", field: "body" } as const;
    const result = await updateHouseholdNote(access.userId, searchId, homeId, noteId, body.data.body);
    if (!result.ok) return result.code === "validation" ? { ...result, field: "body" } : result;
    invalidateHomeDetail(searchId, homeId);
    return { ok: true, noteId: result.noteId } as const;
  });
}

export async function DELETE(request: Request, context: Context) {
  return apiRoute(request, async actor => {
    const params = householdNoteParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId, noteId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId, ["buyer", "partner"], true);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await deleteHouseholdNote(access.userId, searchId, homeId, noteId);
    if (!result.ok) return result;
    invalidateHomeDetail(searchId, homeId);
    return { ok: true, noteId: result.noteId } as const;
  });
}
