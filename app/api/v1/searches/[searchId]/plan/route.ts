import { admitPlanSearch } from "@/lib/api/v1/plan-admission";
import { readPlanApi } from "@/lib/api/v1/plan-read";
import { apiRoute } from "@/lib/api/v1/transport";

export async function GET(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actor => {
    const { searchId } = await context.params;
    const access = await admitPlanSearch(actor, searchId);
    if (!access.ok) return access;
    const values = new URL(request.url).searchParams.getAll("homeId");
    if (values.length > 1) return { ok: false, code: "not_found" } as const;
    return readPlanApi(actor, searchId, values.length === 0 ? undefined : values[0] === "" ? null : values[0]);
  });
}
