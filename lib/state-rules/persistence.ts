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

// Ingestion never shares the pack-import lock. Billing recovery deliberately
// takes only the affected rows, so a busy ingestion lock cannot lose a bill.
export async function ingestionTransaction<T>(db: RulesConnection, work:()=>Promise<T>, lock=true, lockTimeout:"2s"|"10s"="2s"):Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL search_path=public,pg_catalog");
    await db.query(`SET LOCAL lock_timeout='${lockTimeout}'`);
    await db.query("SET LOCAL statement_timeout='30s'");
    if(lock) await db.query("SELECT pg_advisory_xact_lock(104,37)");
    const value=await work();await db.query("COMMIT");return value;
  } catch(error) {await db.query("ROLLBACK");throw error;}
}
