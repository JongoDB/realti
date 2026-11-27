import "server-only";
import { listMembers } from "../../members";
import { admitAddHome, finalAddHomeAdmission } from "./add-home-admission";

const roleOrder: Record<string, number> = { buyer: 0, partner: 1, realtor: 2, family: 3 };
export async function readAddHomeContext(actor: string | null, searchId: string) {
  const access = await admitAddHome(actor, searchId);
  if (!access.ok) return access;
  const members = await listMembers(access.searchId);
  const current = await finalAddHomeAdmission(access.userId, access.searchId, access.role);
  if (!current.ok) return current;
  const others = members.filter(member => member.userId !== access.userId)
    .map(member => ({ role: member.role, name: member.name?.trim().split(/\s+/)[0] || "Member" }))
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || a.name.localeCompare(b.name));
  return { ok: true as const, searchId: access.searchId, names: others.map(member => member.name), closeHref: `/s/${access.searchId}` };
}
