import { searchesParamsSchema, scheduleSearchDeletionRequestSchema } from "@/lib/api/v1/searches";
import { deletionStatusView, requireSearchRecoveryMember } from "@/lib/api/v1/searches-recovery";
import { apiRoute } from "@/lib/api/v1/transport";
import { readApiJson, readEmptyBody } from "@/lib/api/v1/read-json";
import { getSearchDeletionStatus, scheduleSearchDeletion, undoSearchDeletion } from "@/lib/data-rights/deletion";
import { pgUuidPattern } from "@/lib/data-rights/uuid";
import { invalidateSearchMutation } from "@/lib/searches/invalidation";

type Context = { params: Promise<{ searchId: string }> };

export async function GET(request: Request, context: Context) {
  return apiRoute(request, async actorUserId => {
    const params = searchesParamsSchema.safeParse(await context.params);
    if (!params.success || request.body !== null) return { ok: false, code: "validation" } as const;
    // The narrow status reader also authorizes the requester after root erasure;
    // ordinary membership admission would discard that recovery capability.
    const status = await getSearchDeletionStatus(actorUserId, params.data.searchId);
    return status ? { ok: true as const, ...deletionStatusView(status) } : { ok: false as const, code: "not_found" as const };
  });
}

export async function POST(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId, session) => {
    const params = searchesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId } = params.data;
    const access = await requireSearchRecoveryMember(actorUserId, searchId, ["buyer"]);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    if (!json.ok) return { ok: false, code: "validation" } as const;
    const parsed = scheduleSearchDeletionRequestSchema.safeParse(json.value);
    if (!parsed.success) {
      const key = parsed.error.issues[0]?.path[0];
      return { ok: false, code: "validation", ...(key === "confirmation" || key === "mutationId" ? { field: key } : {}) } as const;
    }
    if (!pgUuidPattern.test(parsed.data.mutationId)) return { ok: false, code: "validation", field: "mutationId" } as const;
    const result = await scheduleSearchDeletion({ userId: access.userId, sessionCreatedAt: session.sessionCreatedAt }, searchId,
      parsed.data.confirmation, parsed.data.mutationId);
    if (!result.ok) return { ...result, ...(result.code === "confirmation_mismatch" ? { field: "confirmation" }
      : result.code === "validation" ? { field: "mutationId" } : {}) };
    invalidateSearchMutation(searchId, "schedule-deletion");
    return { ok: true as const, requestedAt: result.requestedAt.toISOString(), purgeAfter: result.purgeAfter.toISOString() };
  });
}

export async function DELETE(request: Request, context: Context) {
  return apiRoute(request, async (actorUserId, session) => {
    const params = searchesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId } = params.data;
    const access = await requireSearchRecoveryMember(actorUserId, searchId, ["buyer"]);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    const result = await undoSearchDeletion({ userId: access.userId, sessionCreatedAt: session.sessionCreatedAt }, searchId);
    if (!result.ok) return result;
    invalidateSearchMutation(searchId, "undo-deletion");
    return { ok: true as const };
  });
}
