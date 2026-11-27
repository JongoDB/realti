import { addHomeParamsSchema, addHomePreviewRequestSchema } from "@/lib/api/v1/add-home";
import { admitAddHome } from "@/lib/api/v1/add-home-admission";
import { previewAddHome } from "@/lib/api/v1/add-home-preview";
import { readApiJson } from "@/lib/api/v1/read-json";
import { apiRoute } from "@/lib/api/v1/transport";

export async function POST(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actor => {
    const params = addHomeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "not_found" } as const;
    const { searchId } = params.data;
    const access = await admitAddHome(actor, searchId);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    if (!json.ok) return { ok: false, code: "validation" } as const;
    const body = addHomePreviewRequestSchema.safeParse(json.value);
    if (!body.success) {
      const field = body.error.issues.find(issue => issue.path.length === 1)?.path[0];
      return { ok: false, code: "validation", ...(typeof field === "string" ? { field } : {}) } as const;
    }
    return previewAddHome(access.userId, searchId, body.data.url);
  });
}
