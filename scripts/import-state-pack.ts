// Owner runs this separately from schema installation and deployment.
// npx tsx scripts/import-state-pack.ts <path> [--apply --imported-by <account-id>]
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
    importedBy: string | undefined;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === "--apply" && !apply) apply = true;
    else if (
      flags[i] === "--imported-by" &&
      !importedBy &&
      flags[i + 1] &&
      !flags[i + 1].startsWith("--")
    )
      importedBy = flags[++i];
    else
      throw new Error(
        "Usage: import-state-pack.ts <path> [--apply --imported-by <account-id>]",
      );
  }
  if (!path || path.startsWith("--"))
    throw new Error("A reviewed pack path is required");
  if (apply && (!env.DATABASE_URL || !importedBy))
    throw new Error(
      "--apply requires an explicit DATABASE_URL and --imported-by account ID; no .env is loaded",
    );
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  const client = targetClient(env.DATABASE_URL);
  printTarget(client);
  try {
    const result = await importStatePack(raw, {
      apply,
      databaseUrl: env.DATABASE_URL,
      importedBy,
      connect: async () => {
        await client!.connect();
        return client!;
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (!apply)
      console.log(
        "DRY RUN: no connection, writes or provider calls. Counts assume absent rows; database conflicts are checked under the apply lock.",
      );
  } finally {
    if (apply) await client?.end();
  }
}
if (isMain(import.meta.url))
  importPackCli(process.argv.slice(2)).catch(scriptFailed);
