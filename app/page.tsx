import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { findOwnedSearch } from "@/lib/searches/create-search";
import { createSearchAction } from "./searches/actions";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const owned = await findOwnedSearch(session.user.id);
  if (owned) redirect(`/s/${owned.id}`);
  const params = await searchParams;
  const error =
    params.error === "validation" || params.error === "owner_already_has_search" ? params.error : null;
  return (
    <main>
      <h1>Create a search</h1>
      <form action={createSearchAction} className="flex flex-col gap-3">
        <label htmlFor="search-name">Search name</label>
        <input id="search-name" name="name" required />
        {error ? <p>{error}</p> : null}
        <button className="min-h-11" type="submit">
          Create search
        </button>
      </form>
    </main>
  );
}
