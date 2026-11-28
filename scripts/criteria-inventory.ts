// Owner-run, read-only. docs/specs/ci-hardening.md § RLT-33 "Read-only inventory".
// DATABASE_URL="<explicit direct URL>" node --import tsx scripts/criteria-inventory.ts
//
// One transaction, SET TRANSACTION READ ONLY, one count, then ROLLBACK. It prints only
// { schemaVersion, database, checkedAt, rowCount }: no rule text, emails, URL or credentials.
// Exit 0 when the legacy criteria table is empty, 2 when rows remain (the RLT-33 deploy gate
// fails), 1 on a refused target or a failed connection. It never deletes, migrates or runs DDL.
import { Client } from "pg";
import { isMain } from "./state-pack-script";

export type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// The owner-confirmed logical alias for the shared beta/production database, not a connection string.
const database = "shared-neon";

export async function countCriteria(db: Queryable, now: () => Date = () => new Date(), log: (line: string) => void = console.log) {
  await db.query("BEGIN");
  try {
    await db.query("SET TRANSACTION READ ONLY");
    await db.query("SET LOCAL statement_timeout = '15s'");
    await db.query("SET LOCAL lock_timeout = '2s'");
    const { rows } = await db.query("select count(*)::int as n from public.criteria");
    const rowCount = Number(rows[0]?.n);
    if (!Number.isSafeInteger(rowCount) || rowCount < 0) throw Object.assign(new Error("count"), { code: "EBADCOUNT" });
    log(JSON.stringify({ schemaVersion: 1, database, checkedAt: now().toISOString(), rowCount }));
    return rowCount;
  } finally {
    await db.query("ROLLBACK");
  }
}

export function refuseTarget(databaseUrl: string | undefined): string | undefined {
  if (!databaseUrl?.trim()) return "An explicit DATABASE_URL is required; no .env files are loaded.";
  let target: URL;
  try {
    target = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(target.protocol) || !target.hostname) throw new Error();
  } catch {
    return "DATABASE_URL must be an explicit PostgreSQL URL; no connection text is printed.";
  }
  if ([target.hostname, ...target.searchParams.getAll("host")].some((host) => host.toLowerCase().includes("-pooler"))) {
    return "Neon pooled connections (-pooler) are refused. Use the direct (unpooled) URL for the same database, branch and role.";
  }
  return undefined;
}

// Only a SQLSTATE or a Node error code; never a driver message, which can name the host.
export function errorCode(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^([0-9A-Z]{5}|E[A-Z_]+)$/.test(code) ? code : "unknown";
}

type Connection = Queryable & { connect: () => Promise<unknown>; end: () => Promise<unknown> };
const pgConnection = (databaseUrl: string): Connection =>
  new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, application_name: "realti-criteria-inventory" }) as unknown as Connection;

export async function inventoryMain({
  args = process.argv.slice(2),
  env = process.env,
  log = console.log,
  connection = pgConnection,
}: { args?: readonly string[]; env?: Readonly<Record<string, string | undefined>>; log?: (line: string) => void; connection?: (databaseUrl: string) => Connection } = {}) {
  if (args.length) {
    log("Criteria inventory accepts no arguments; it never deletes rules.");
    return 1;
  }
  const refusal = refuseTarget(env.DATABASE_URL);
  if (refusal) {
    log(refusal);
    return 1;
  }
  const client = connection(env.DATABASE_URL!);
  try {
    await client.connect();
    const rowCount = await countCriteria(client, undefined, log);
    if (rowCount > 0) log(`STOP: ${rowCount} legacy criteria rows remain. Do not deploy RLT-33 Step A; review them with Jon.`);
    return rowCount > 0 ? 2 : 0;
  } catch (error) {
    log(`Criteria inventory failed (code ${errorCode(error)}). Read-only; nothing was written.`);
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

// No top-level await: tsx can load this file as CommonJS, which rejects it (PR #100, 0024).
if (isMain(import.meta.url)) void inventoryMain().then((code) => { process.exitCode = code; });
