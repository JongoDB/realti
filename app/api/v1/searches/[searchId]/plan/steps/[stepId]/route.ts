import { readPlanStepApi } from "@/lib/api/v1/plan-read";
import { apiRoute } from "@/lib/api/v1/transport";

export async function GET(request: Request, context: { params: Promise<{ searchId: string; stepId: string }> }) {
  return apiRoute(request, async actor => {
    const { searchId, stepId } = await context.params;
    return readPlanStepApi(actor, searchId, stepId);
  });
}
