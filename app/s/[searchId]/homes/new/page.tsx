import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { listMembers, shownName } from "@/lib/members";
import { AddHomeForm } from "./add-home-form";

export const dynamic = "force-dynamic";

// The bar's line names everyone else in the search, as the mockup does: "Pat, Rae and Gran".
const roleOrder: Record<string, number> = { buyer: 0, partner: 1, realtor: 2, family: 3 };

export default async function AddHomePage({ params }: { params: Promise<{ searchId: string }> }) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/new`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const others = (await listMembers(searchId))
    .filter((member) => member.userId !== session.user.id)
    .map((member) => ({ role: member.role, name: shownName(member.name, member.email).split(/\s+/)[0] }))
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || a.name.localeCompare(b.name));
  return <AddHomeForm searchId={searchId} names={others.map((member) => member.name)} />;
}
