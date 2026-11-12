import { RulesReviewError } from "./errors";
// Small SQL boundary shared by pg and isolated PGlite tests. No connection at import.
export interface RulesConnection {
  query<T = Record<string, unknown>>(
    statement: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

export async function rulesTransaction<T>(
  db: RulesConnection,
  work: () => Promise<T>,
): Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL statement_timeout='30s'");
    const { rows } = await db.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(104,36) AS locked",
    );
    if (!rows[0]?.locked)
      throw new RulesReviewError("Another state pack operation holds the lock");
    const result = await work();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
