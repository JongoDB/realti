import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { searchChanges } from "../db/schema";
import type { DomainTx } from "../plans/commands";

export type CaptureState = Readonly<{ generation: number; startedAt: string }>;
export type WarningKind = "needs_recheck" | "rule_updated" | "retired" | "source_check_overdue";
export type CaptureChange = {
  searchId: string;
  kind: "home.added" | "home.updated" | "vote.changed" | "comment.added" | "step.created" | "warning.added" | "warning.removed";
  originId: string;
  actorUserId?: string | null;
  homeId?: string | null;
  commentId?: string | null;
  stepId?: string | null;
  voteSubjectKey?: string | null;
  warningKind?: WarningKind | null;
};

// Transaction identities never escape into durable data. Repeated calls inside
// a command reuse the barrier held from before its ordinary domain locks.
const states = new WeakMap<DomainTx, CaptureState | null>();
export async function captureBarrier(tx: DomainTx): Promise<CaptureState | null> {
  if (states.has(tx)) return states.get(tx)!;
  await tx.execute(sql`select pg_advisory_xact_lock_shared(104,56)`);
  const { rows } = await tx.execute<{ generation: number; started_at: string }>(sql`
    select capture_generation as generation,
      to_char(capture_started_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as started_at
    from notification_runtime where id=1 and capture_protocol=1
      and capture_generation>=1 and capture_started_at is not null`);
  const row = rows[0];
  const state = row ? Object.freeze({ generation: row.generation, startedAt: row.started_at }) : null;
  states.set(tx, state);
  return state;
}

/** The sole insertion path. An inactive protocol leaves ordinary writes intact. */
export async function journalChange(tx: DomainTx, state: CaptureState | null, input: CaptureChange) {
  if (!states.has(tx) || states.get(tx) !== state) throw new Error("capture_barrier_required");
  if (!state) return;
  await tx.insert(searchChanges).values({ ...input, captureGeneration: state.generation })
    .onConflictDoNothing({ target: [searchChanges.searchId, searchChanges.kind, searchChanges.originId] });
}

/** Caller holds the actual home row lock, including when the vote pair is absent. */
export async function captureVoteSubjectKey(tx: DomainTx, homeId: string, userId: string) {
  if (!states.has(tx)) throw new Error("capture_barrier_required");
  const [previous] = await tx.select({ key: searchChanges.voteSubjectKey }).from(searchChanges)
    .where(and(eq(searchChanges.homeId, homeId), eq(searchChanges.actorUserId, userId), eq(searchChanges.kind, "vote.changed")))
    .orderBy(desc(searchChanges.occurredAt), desc(searchChanges.id)).limit(1);
  return previous?.key ?? randomUUID();
}
