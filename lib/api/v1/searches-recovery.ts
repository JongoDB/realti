import "server-only";
import { isRole, readRenderMemberState, type Role } from "../../authz";
import type { SearchDeletionStatus } from "../../data-rights/deletion";
import type { SearchDeletionData } from "./searches";

// Explicitly project the notice before serialization: a non-buyer receives
// neither a search name nor any of the owner's recovery capabilities.
export function deletionStatusView(status: SearchDeletionStatus): SearchDeletionData {
  const requestedAt = status.requestedAt.toISOString();
  if (!status.buyer) return { buyer: false, requestedAt };
  return {
    buyer: true, requestedAt, purgeAfter: status.purgeAfter.toISOString(),
    state: status.state, canUndo: status.canUndo, delayed: status.delayed,
    ...(status.name === undefined ? {} : { name: status.name }),
  };
}

// This preflight permits the existing fence, never content access. Commands
// still authorize the owner and session again under their transaction locks.
export async function requireSearchRecoveryMember(actorId: string | null, searchId: string, allowed?: readonly Role[]) {
  if (!actorId) return { ok: false as const, code: "unauthenticated" as const };
  const member = await readRenderMemberState(actorId, searchId);
  if (!member || !isRole(member.role)) return { ok: false as const, code: "not_found" as const };
  if (allowed && !allowed.includes(member.role)) return { ok: false as const, code: "forbidden" as const };
  return { ok: true as const, userId: member.userId, role: member.role };
}
