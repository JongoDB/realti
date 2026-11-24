import { searchAvailable } from "@/lib/data-rights/guards";
import { eq } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { getDb } from "@/lib/db/client";
import { homes, photos } from "@/lib/db/schema";
import { getBlobStore } from "@/lib/photos/blob-store";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, context: { params: Promise<{ photoId: string }> }) {
  const { photoId } = await context.params;
  if (!uuidPattern.test(photoId)) return new Response(null, { status: 404 });
  const session = await getSession();
  if (!session) return new Response(null, { status: 401 });
  const [row] = await getDb()
    .select({ storageKey: photos.storageKey, searchId: homes.searchId })
    .from(photos)
    .innerJoin(homes, eq(photos.homeId, homes.id))
    .where(eq(photos.id, photoId));
  if (!row) return new Response(null, { status: 404 });
  const access = await requireMember(session.user.id, row.searchId);
  if (!access.ok) return new Response(null, { status: access.code === "unauthenticated" ? 401 : 404 });
  const blob = await getBlobStore().read(row.storageKey);
  if (!blob || !await searchAvailable(getDb(), row.searchId)) return new Response(null, { status: 404 });
  return new Response(Buffer.from(blob.body), {
    headers: { "content-type": "image/webp", "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
  });
}
