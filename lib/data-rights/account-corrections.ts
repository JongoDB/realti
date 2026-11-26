import type { RulesConnection } from "../state-rules/persistence";

/** Account cleanup adapter for TRUST: call before the final auth user deletion.
 * The caller supplies its dedicated local/owner-authorized connection. This
 * module never opens a database, schedules deletion, or erases a search.
 */
export async function eraseAccountCorrections(userId: string, options: { db: RulesConnection }) {
  if (!userId.trim()) throw new Error("Account erasure requires a subject");
  const { db } = options;
  await db.query("BEGIN");
  try {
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
    await db.query("COMMIT");
    return { scrubbed: result.rows[0].scrubbed };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
