import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { isRole, requireMember, type Role } from "../../authz";
import { getDb } from "../../db/client";
import { homes } from "../../db/schema";
import { isPgUuid } from "../../data-rights/uuid";

// Admission precedes body reads. The existing commands still authorize again
// under their write locks. The final SELECT also closes membership/fence races.
export async function admitHomeDetail(actor: string | null, searchId: string, homeId: string, roles?: readonly Role[], hidden = false) {
  const access = await requireMember(actor, searchId);
  if (!access.ok) return access;
  if (!isRole(access.role) || !isPgUuid(homeId)) return { ok: false as const, code: "not_found" as const };
  const [home] = await getDb().select({ id: homes.id }).from(homes).where(and(
    eq(homes.id, homeId), eq(homes.searchId, searchId),
    sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id = ${access.userId} and search_id = ${searchId}::uuid and removed_at is null and role = ${access.role})`,
  ));
  if (!home) return { ok: false as const, code: "not_found" as const };
  if (roles && !roles.includes(access.role)) return { ok: false as const, code: hidden ? "not_found" as const : "forbidden" as const };
  return { ok: true as const, userId: access.userId, role: access.role };
}
