import { confirmPlanDateRequestSchema, planStepParamsSchema, planVersionQuerySchema } from "@/lib/api/v1/plan";
import { admitPlanStep } from "@/lib/api/v1/plan-admission";
import { readPlanDateConsent } from "@/lib/api/v1/plan-date-confirmation";
import { invalidatePlan } from "@/lib/api/v1/plan-invalidation";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { confirmStepDate } from "@/lib/plans/dates";

type Context = { params: Promise<{ searchId: string; stepId: string }> };

export async function GET(request: Request, context: Context) {
  return apiRoute(request, async actor => {
    const params = planStepParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId, stepId } = params.data;
    const access = await admitPlanStep(actor, searchId, stepId);
    if (!access.ok) return access;
    const versions = new URL(request.url).searchParams.getAll("expectedVersion");
    const query = planVersionQuerySchema.safeParse({ expectedVersion: versions.length === 1 ? versions[0] : undefined });
    if (!query.success) return { ok: false, code: "validation", field: "expectedVersion" } as const;
    return readPlanDateConsent(access.userId, searchId, stepId, query.data.expectedVersion);
  });
}

export async function POST(request: Request, context: Context) {
  return apiRoute(request, async actor => {
    const params = planStepParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId, stepId } = params.data;
    const access = await admitPlanStep(actor, searchId, stepId);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    if (!json.ok) return { ok: false, code: "validation" } as const;
    const parsed = confirmPlanDateRequestSchema.safeParse(json.value);
    if (!parsed.success) {
      const field = parsed.error.issues.find(issue => issue.path.length === 1)?.path[0];
      return { ok: false, code: "validation", ...(typeof field === "string" ? { field } : {}) } as const;
    }
    // The command authorizes and binds receipts before lifecycle/version checks.
    // In particular, archived successful confirmations remain replayable.
    const result = await confirmStepDate(access.userId, searchId, stepId, parsed.data);
    if (!result.ok) return { ok: false as const, code: result.code };
    invalidatePlan(searchId);
    return { ok: true as const, stepId: result.stepId };
  });
}
