import { after } from "next/server";
import { homesListQuerySchema, homesParamsSchema, removeHomesRequestSchema } from "@/lib/api/v1/homes";
import { readHomesList } from "@/lib/api/v1/homes-list";
import { apiRoute } from "@/lib/api/v1/transport";
import { readApiJson } from "@/lib/api/v1/read-json";
import { deleteHomes } from "@/lib/homes/commands";
import { requireMember } from "@/lib/authz";
import { homeRemovalAfter } from "@/lib/photos/remove-home-files";
import { addHomeParamsSchema, addHomeSaveRequestSchema } from "@/lib/api/v1/add-home";
import { admitAddHome } from "@/lib/api/v1/add-home-admission";
import { saveAddHome } from "@/lib/api/v1/add-home-save";

export const maxDuration = 90;

export async function GET(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actorUserId => {
    const params = homesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" };
    const search = new URL(request.url).searchParams;
    const query = homesListQuerySchema.parse(Object.fromEntries(
      [...new Set(search.keys())].map(key => [key, search.getAll(key)]),
    ));
    return readHomesList(actorUserId, params.data.searchId, query);
  });
}

export async function POST(request: Request, context: { params: Promise<{ searchId: string }> }) {
  return apiRoute(request, async actor => {
    const params = addHomeParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const access = await admitAddHome(actor, params.data.searchId);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const body = addHomeSaveRequestSchema.safeParse(json.ok ? json.value : null);
    if (!body.success) {
      const field = body.error.issues.length === 1 ? body.error.issues[0].path.at(-1) : undefined;
      return { ok: false, code: "validation", ...(typeof field === "string" ? { field } : {}) } as const;
    }
    return saveAddHome(access.userId, params.data.searchId, body.data, after);
  }, { duplicateHome: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ searchId: string }> }) {
  const cleanupAfter = homeRemovalAfter(after);
  return apiRoute(request, async actorUserId => {
    const params = homesParamsSchema.safeParse(await context.params);
    if (!params.success) return { ok: false, code: "validation" } as const;
    const access = await requireMember(actorUserId, params.data.searchId, ["buyer", "partner"]);
    if (!access.ok) return access;
    const json = await readApiJson(request);
    const body = removeHomesRequestSchema.safeParse(json.ok ? json.value : null);
    if (!body.success) return { ok: false, code: "validation", field: "homeIds" } as const;
    const result = await deleteHomes(actorUserId, params.data.searchId, body.data.homeIds, cleanupAfter);
    return !result.ok && result.code === "validation" ? { ...result, field: "homeIds" } : result;
  });
}
