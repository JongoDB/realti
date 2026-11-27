import { after } from "next/server";
import { addHomeImportRequestSchema, addHomeParamsSchema } from "@/lib/api/v1/add-home";
import { admitAddHome } from "@/lib/api/v1/add-home-admission";
import { importAddHomes } from "@/lib/api/v1/add-home-import";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";
import { limitResponseHeaders, retrySeconds } from "@/lib/limit-response";

type Context = { params: Promise<{ searchId: string }> };

export const maxDuration = 90;

export async function POST(request: Request, context: Context) {
  let retry: number | undefined;
  const response = await apiRoute(request, async actor => {
    const params = addHomeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const { searchId } = params.data;
    const access = await admitAddHome(actor, searchId);
    if (!access.ok) return access;
    const body = await readApiJson(request);
    if (!body.ok) return { ok: false, code: "validation" } as const;
    const parsed = addHomeImportRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      const field = parsed.error.issues.find(issue => issue.path.length === 1)?.path[0];
      return { ok: false, code: "validation", ...(typeof field === "string" ? { field } : {}) } as const;
    }
    const result = await importAddHomes(access.userId, searchId, parsed.data.links, after);
    if (!result.ok) return result;
    const { retryAfter, ...data } = result;
    retry = retrySeconds(retryAfter);
    return data;
  });
  if (response.status === 200 && retry !== undefined) {
    return new Response(response.body, { status: response.status, headers: limitResponseHeaders(retry, response.headers) });
  }
  return response;
}
