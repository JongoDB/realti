import { notFound } from "next/navigation";
import { requireRenderMember } from "@/lib/authz";
import { getRenderSession } from "@/lib/request-reads";

export const dynamic = "force-dynamic";

export default async function RequestPolicies({ searchParams }: { searchParams: Promise<{ searchId: string }> }) {
  if (process.env.E2E !== "1" || process.env.VERCEL_ENV !== undefined) notFound();
  const { searchId } = await searchParams;
  const [session] = await Promise.all([getRenderSession(), getRenderSession()]);
  if (!session) notFound();
  const all = await requireRenderMember(session.user.id, searchId);
  if (!all.ok) notFound();
  // New arrays with opposite policies must share the row, never the authorization decision.
  const allowed = await requireRenderMember(session.user.id, searchId, [all.role]);
  const denied = await requireRenderMember(session.user.id, searchId, [all.role === "buyer" ? "family" : "buyer"]);
  const again = await requireRenderMember(session.user.id, searchId, [all.role]);
  return <p>RLT31_E2E_REQUEST_POLICIES allowed:{String(allowed.ok)}|denied:{String(denied.ok)}|again:{String(again.ok)}</p>;
}
