import { lockSearchFence } from "../data-rights/guards";
import { and, eq, isNull } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { searches, user } from "../db/schema";
import { logEvent } from "../log";
import type { BuyerBrief } from "./model";
import { parseBrief } from "./parse";

export async function readBrief(searchId: string): Promise<BuyerBrief | null> {
  const [row] = await getDb().select({ brief: searches.brief }).from(searches).where(and(eq(searches.id, searchId), isNull(searches.deletionRequestId)));
  if (!row?.brief) return null;
  const parsed = parseBrief(row.brief);
  return parsed.ok ? parsed.brief : null;
}

export async function saveBrief(actorUserId: string | null, searchId: string, input: unknown) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  const parsed = parseBrief(input);
  if (!parsed.ok) return { ok: false as const, code: "validation" as const };
  return getDb().transaction(async tx => {
    // Serialize search-root edits before SHARE admission can require an upgrade.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, access.userId)).for("no key update");
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.update(searches).set({ brief: parsed.brief }).where(eq(searches.id, searchId));
    logEvent({ msg: "brief saved", event: "brief.saved", userId: access.userId, searchId });
    return { ok: true as const };
  });
}
