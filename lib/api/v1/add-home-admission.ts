import "server-only";
import { requireMember, type MemberContext, type Role } from "../../authz";

// Only route admission supplies this context; never decode it from a body.
export type AdmittedAddHome = Readonly<Pick<MemberContext, "userId" | "searchId" | "role">>;

export function admitAddHome(actor: string | null, searchId: string) {
  return requireMember(actor, searchId);
}

export async function finalAddHomeAdmission(actor: string | null, searchId: string, originalRole: Role) {
  const current = await requireMember(actor, searchId);
  if (!current.ok) return current;
  if (current.role !== originalRole) return { ok: false as const, code: "not_found" as const };
  return current;
}
