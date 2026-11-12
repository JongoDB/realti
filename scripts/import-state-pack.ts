import { RulesReviewError } from "../lib/state-rules/errors";
// Owner runs this separately from schema installation and deployment.
// npx tsx scripts/import-state-pack.ts <path> [--check-db | --apply --imported-by <account-id>]
import { readFile } from "node:fs/promises";
import { importStatePack } from "../lib/state-rules/packs";
import {
  isMain,
  printTarget,
  scriptFailed,
  targetClient,
} from "./state-pack-script";

export async function importPackCli(
  args: string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const [path, ...flags] = args;
  let apply = false,
    checkDb = false,
    importedBy: string | undefined;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === "--apply" && !apply) apply = true;
    else if (flags[i] === "--check-db" && !checkDb) checkDb = true;
    else if (
      flags[i] === "--imported-by" &&
      !importedBy &&
      flags[i + 1] &&
      !flags[i + 1].startsWith("--")
    )
      importedBy = flags[++i];
    else
      throw new RulesReviewError(
        "Usage: import-state-pack.ts <path> [--check-db | --apply --imported-by <account-id>]",
      );
  }
  if (!path || path.startsWith("--"))
    throw new RulesReviewError("A reviewed pack path is required");
  if (apply && (!env.DATABASE_URL || !importedBy))
    throw new RulesReviewError(
      "--apply requires an explicit DATABASE_URL and --imported-by account ID; no .env is loaded",
    );
  if (checkDb && (apply || !env.DATABASE_URL))
    throw new RulesReviewError(
      "--check-db is a dry-run option requiring an explicit DATABASE_URL",
    );
  const text = await readFile(path, "utf8");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RulesReviewError("Invalid JSON pack");
  }
  const client = targetClient(env.DATABASE_URL);
  printTarget(client);
  try {
    if (checkDb) {
      await client!.connect();
      await client!.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client!.query("SET LOCAL search_path=public,pg_catalog");
      await client!.query("SET LOCAL lock_timeout='2s'");
      await client!.query("SET LOCAL statement_timeout='30s'");
    }
    const result = await importStatePack(raw, {
      apply,
      databaseUrl: env.DATABASE_URL,
      importedBy,
      inspect: checkDb ? client : undefined,
      connect: async () => {
        await client!.connect();
        return client!;
      },
    });
    if (checkDb) await client!.query("ROLLBACK");
    console.log(JSON.stringify(result, null, 2));
    if (!apply)
      console.log(
        checkDb
          ? "DRY RUN: read-only database inspection; no writes or provider calls. Apply revalidates under its lock."
          : "DRY RUN: no connection, writes or provider calls. Counts assume absent rows; use --check-db with an explicit DATABASE_URL to inspect conflicts.",
      );
  } finally {
    if (apply || checkDb) await client?.end();
  }
}
if (isMain(import.meta.url))
  importPackCli(process.argv.slice(2)).catch(scriptFailed);
