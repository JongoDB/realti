import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { emptyHomesList, saveHomeLabel } from "@/lib/copy";
import { getDb } from "@/lib/db/client";
import { searches } from "@/lib/db/schema";
import { listHomes } from "@/lib/homes/commands";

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
  const listed = await listHomes(session.user.id, searchId);
  if (!listed.ok) notFound();
  return (
    <main className="mx-auto w-full max-w-[40rem]">
      <h1>{search.name}</h1>
      {access.role === "realtor" ? null : (
        <a className="inline-flex min-h-11 min-w-11 items-center" href={`/s/${searchId}/homes/new`}>
          {saveHomeLabel}
        </a>
      )}
      {listed.homes.length === 0 ? (
        <p>{emptyHomesList}</p>
      ) : (
        <ul>
          {listed.homes.map((home) => (
            <li key={home.id}>
              <a href={`/s/${searchId}/homes/${home.id}`}>{home.city ?? home.displayHost}</a>
              {home.coverPhotoUrl ? (
                // Same-origin member route. next/image would leave this app.
                // eslint-disable-next-line @next/next/no-img-element
                <img alt="" src={home.coverPhotoUrl} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
