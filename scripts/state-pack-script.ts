import { ZodError } from "zod";
import { RulesReviewError } from "../lib/state-rules/errors";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

export function isMain(moduleUrl: string) {
  return (
    !!process.argv[1] &&
    realpathSync(fileURLToPath(moduleUrl)) === realpathSync(process.argv[1])
  );
}
export function targetClient(databaseUrl?: string, applicationName="realti-rlt104-owner-import") {
  if (!databaseUrl) return undefined;
  try {
    return new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5000,
      query_timeout: 35000,
      application_name: applicationName,
    });
  } catch {
    throw new Error(
      "DATABASE_URL must be a valid PostgreSQL connection string",
    );
  }
}
export function printTarget(client?: Client) {
  // Parsed effective target only: never user, password, query options or full URL.
  console.log(
    client
      ? `Target host: ${JSON.stringify(client.host)}; database: ${JSON.stringify(client.database)}`
      : "Target host: <not set>; database: <not set>",
  );
}
export function scriptFailed(error: unknown) {
  if (error instanceof RulesReviewError)
    console.error(`State pack rejected: ${error.message}`);
  else if (error instanceof ZodError) {
    const first = error.issues[0];
    const reason =
      first?.code === "unrecognized_keys"
        ? "Unexpected fields"
        : (first?.message ?? "Invalid pack schema");
    console.error(
      `State pack rejected at ${first?.path.join(".") || "pack"}: ${reason}`,
    );
  } else
    console.error(
      "State pack operation failed; no database errors, source text or credentials are logged. Review the input and target locally.",
    );
  process.exitCode = 1;
}
