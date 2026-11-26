import { planStepParamsSchema, removePlanStepRequestSchema } from "@/lib/api/v1/plan";
import { admitPlanStep } from "@/lib/api/v1/plan-admission";
import { invalidatePlan } from "@/lib/api/v1/plan-invalidation";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { removePlanStep } from "@/lib/plans/review";

export async function POST(request: Request, context: { params: Promise<{ searchId: string; stepId: string }> }) {
  return apiRoute(request, async actor => {
    const params = planStepParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId, stepId } = params.data;
    const access = await admitPlanStep(actor, searchId, stepId);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    if (!json.ok) return { ok: false, code: "validation" } as const;
    const body = removePlanStepRequestSchema.safeParse(json.value);
    if (!body.success) {
      const field = body.error.issues.find(issue => issue.path.length === 1)?.path[0];
      return { ok: false, code: "validation", ...(typeof field === "string" ? { field } : {}) } as const;
    }
    const result = await removePlanStep(access.userId, searchId, stepId, body.data);
    if (!result.ok) return result;
    invalidatePlan(searchId);
    return { ok: true, stepId: result.stepId } as const;
  });
}
