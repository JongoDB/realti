import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { waitingOnRealtorLabel } from "@/lib/copy";
import { listActiveMemberships, roleLabel } from "@/lib/members";
import { countHomes, countSentIntents } from "@/lib/searches/counts";
import { findOwnedSearch } from "@/lib/searches/create-search";
import { createSearchAction } from "./searches/actions";

export const dynamic = "force-dynamic";

function MembershipRow({
  row,
}: {
  row: { searchId: string; name: string; role: string; homeCount: number; sentIntentCount: number };
}) {
  return (
    <li className="person">
      <a className="font-display text-2xl" href={`/s/${row.searchId}`}>
        {row.name}
      </a>{" "}
      {`${roleLabel(row.role)} ${row.homeCount}${row.role === "family" ? "" : ` ${waitingOnRealtorLabel} ${row.sentIntentCount}`}`}
    </li>
  );
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const owned = await findOwnedSearch(session.user.id);
  const memberships = await listActiveMemberships(session.user.id);
  const hasOther = memberships.some((row) => row.searchId !== owned?.id);
  if (owned && !hasOther) redirect(`/s/${owned.id}`);
  const rows = await Promise.all(
    memberships.map(async (row) => ({
      ...row,
      homeCount: await countHomes(row.searchId),
      sentIntentCount: await countSentIntents(row.searchId),
    })),
  );
  const params = await searchParams;
  const error =
    params.error === "validation" || params.error === "owner_already_has_search" ? params.error : null;
  return (
    <main className="legacy flex flex-col gap-4">
      {owned ? null : (
        <>
          <p className="mark">Realti</p>
          <h1>Create a search</h1>
          <form action={createSearchAction} className="sheet flex flex-col gap-3">
            <div className="field">
              <label htmlFor="search-name">Search name</label>
              <input id="search-name" name="name" required />
            </div>
            {error ? <p className="error">{error}</p> : null}
            <button className="primary min-h-11" type="submit">
              Create search
            </button>
          </form>
        </>
      )}
      {rows.length > 0 ? (
        <ul className="people">
          {rows.map((row) => (
            <MembershipRow key={row.searchId} row={row} />
          ))}
        </ul>
      ) : null}
    </main>
  );
}
