import { getEnv } from "@/lib/env";
export const maxDuration = 90;

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { listMembers } from "@/lib/members";
import { personName } from "@/lib/names";
import { AddHomeForm } from "./add-home-form";

export const dynamic = "force-dynamic";

// The bar's line names everyone else in the search: "Pat, Rae, and Gran" (lib/names.ts listNames).
const roleOrder: Record<string, number> = { buyer: 0, partner: 1, realtor: 2, family: 3 };

export default async function AddHomePage({ params }: { params: Promise<{ searchId: string }> }) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/new`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const others = (await listMembers(searchId))
    .filter((member) => member.userId !== session.user.id)
    .map((member) => ({ role: member.role, name: personName(member) }))
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || a.name.localeCompare(b.name));
  return <AddHomeForm searchId={searchId} names={others.map((member) => member.name)} />;
}
