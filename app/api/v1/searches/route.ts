import { apiRoute } from "@/lib/api/v1/transport";
import { readSearchesList } from "@/lib/api/v1/searches-list";
import { createSearchRequestSchema } from "@/lib/api/v1/searches";
import { readApiJson } from "@/lib/api/v1/read-json";
import { createSearch } from "@/lib/searches/create-search";

export async function GET(request: Request) {
  return apiRoute(request, actorUserId => {
    const values = new URL(request.url).searchParams.getAll("left");
    return readSearchesList(actorUserId, values.length === 1 && values[0] === "1");
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async actorUserId => {
    const json = await readApiJson(request);
    const body = createSearchRequestSchema.safeParse(json.ok ? json.value : null);
    if (!body.success) return { ok: false, code: "validation", field: "name" } as const;
    const result = await createSearch(actorUserId, body.data.name);
    if (!result.ok) return result.code === "validation" ? { ...result, field: "name" } : result;
    return { ok: true, searchId: result.searchId, href: `/s/${result.searchId}` } as const;
  });
}
