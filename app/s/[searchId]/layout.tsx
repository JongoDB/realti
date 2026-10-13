import { Guide } from "@/app/guide";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { SearchNav } from "./search-nav";

export default async function SearchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ searchId: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  const access = session ? await requireMember(session.user.id, searchId) : null;
  const role = access?.ok ? access.role : null;
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-4">{children}</div>
      {role ? <Guide searchId={searchId} role={role} /> : null}
      <SearchNav searchId={searchId} offers={role !== "family"} />
    </div>
  );
}
