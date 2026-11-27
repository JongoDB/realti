import { addHomeParamsSchema } from "@/lib/api/v1/add-home";
import { readAddHomeContext } from "@/lib/api/v1/add-home-context";
import { apiRoute } from "@/lib/api/v1/transport";

export async function GET(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actor => {
    const params = addHomeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    return readAddHomeContext(actor, params.data.searchId);
  });
}
