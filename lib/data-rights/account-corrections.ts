import type { RulesConnection } from "../state-rules/persistence";

/** Account-cleanup stage for RLT-71. Requires the caller's already-open
 * transaction on this connection; never begins, commits, or rolls it back.
 * Transaction-local bounds apply to the remainder of that transaction. The
 * caller must roll back on failure and delete the auth user only after cleanup.
 * Never use this stage for search erasure.
 */
export async function eraseAccountCorrections(userId: string, options: { db: RulesConnection }) {
  if (!userId.trim()) throw new Error("Account erasure requires a subject");
  const { db } = options;
  await db.query("SET LOCAL search_path=public,pg_catalog");
  await db.query("SET LOCAL lock_timeout='2s'");
  await db.query("SET LOCAL statement_timeout='10s'");
  // The 0023 trigger is shared with ON DELETE SET NULL. It removes every
  // private correction field and invalidates stale owner forms exactly once.
  const result = await db.query<{ scrubbed: number }>(`WITH scrubbed AS (
    UPDATE public.rule_corrections SET
      submitter_id=CASE WHEN submitter_id=$1 THEN NULL ELSE submitter_id END,
      resolved_by=NULL
    WHERE submitter_id=$1 OR resolved_by=$1 RETURNING 1
  ) SELECT count(*)::integer AS scrubbed FROM scrubbed`, [userId]);
  return { scrubbed: result.rows[0].scrubbed };
}

/** Standalone entry point. Supply a dedicated connection with no open
 * transaction; this wrapper owns BEGIN/COMMIT and rolls back on failure.
 */
export async function eraseAccountCorrectionsStandalone(userId: string, options: { db: RulesConnection }) {
  if (!userId.trim()) throw new Error("Account erasure requires a subject");
  const { db } = options;
  await db.query("BEGIN");
  try {
    const result = await eraseAccountCorrections(userId, options);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
