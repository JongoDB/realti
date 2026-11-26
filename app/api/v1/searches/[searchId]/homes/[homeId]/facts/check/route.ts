import { after } from "next/server";
import { homeDetailParamsSchema } from "@/lib/api/v1/home-detail";
import { admitHomeDetail } from "@/lib/api/v1/home-detail-admission";
import { checkHomeFacts } from "@/lib/api/v1/home-facts-check";
import { readEmptyBody } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";

type Context = { params: Promise<{ searchId: string; homeId: string }> };

export const maxDuration = 90;

export async function POST(request: Request, context: Context) {
  return apiRoute(request, async actor => {
    const params = homeDetailParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId, homeId } = params.data;
    const access = await admitHomeDetail(actor, searchId, homeId);
    if (!access.ok) return access;
    if (!(await readEmptyBody(request)).ok) return { ok: false, code: "validation" } as const;
    return checkHomeFacts(access.userId, searchId, homeId, after);
  });
}
