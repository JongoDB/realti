import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { emptyHomesList } from "@/lib/copy";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

export default async function SearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
      if (typeof value === "string") query.append(key, value);
      else if (Array.isArray(value)) for (const item of value) query.append(key, item);
    }
    const qs = query.toString();
    const callback = acceptedCallbackUrl(`/s/${searchId}${qs ? `?${qs}` : ""}`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [search] = await getDb().select().from(searches).where(eq(searches.id, searchId));
  if (!search) notFound();
  return (
    <main>
      <h1>{search.name}</h1>
      <p>{emptyHomesList}</p>
    </main>
  );
}
