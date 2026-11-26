import { Client } from "pg";
import { loadAssistanceCatalog } from "../lib/assistance-programs/catalog";
import { pendingSourceRegistrations, registerPendingAssistanceSources } from "../lib/assistance-programs/registration";

const cliMessages = {
  usage: "Usage: register-assistance-sources.ts --state USPS [--apply]",
  catalog_missing: "Assistance catalog: Not on file. Review --state and the catalog files.",
  catalog_invalid: "Assistance catalog could not be read. Review the catalog file locally.",
  database_required: "--apply requires an explicit DATABASE_URL; no .env is loaded",
  database_invalid: "DATABASE_URL must be a valid PostgreSQL connection string",
  registration_conflict: "Assistance source registration conflicts with existing metadata; stop for owner review.",
} as const;
class CliError extends Error {
  constructor(readonly code: keyof typeof cliMessages) { super(code); }
}

// Usage: node --conditions=react-server --import tsx scripts/register-assistance-sources.ts --state PA [--apply]
// Default dry run opens no database connection. Applying requires an explicitly
// supplied DATABASE_URL; only the owner applies this to the shared database.
async function main() {
  const args = process.argv.slice(2);
  const position = args.indexOf("--state"), state = position >= 0 ? args[position + 1] : undefined;
  if (!state || !/^[A-Z]{2}$/.test(state) || args.filter(arg => arg === "--state").length !== 1 ||
    args.filter(arg => arg === "--apply").length > 1 ||
    args.some((arg, index) => arg !== "--state" && index !== position + 1 && arg !== "--apply")) throw new CliError("usage");
  let catalog: ReturnType<typeof loadAssistanceCatalog>;
  try { catalog = loadAssistanceCatalog(state, { strict: true }); }
  catch { throw new CliError("catalog_invalid"); }
  if (!catalog) throw new CliError("catalog_missing");
  const pending = pendingSourceRegistrations(catalog);
  if (!args.includes("--apply")) {
    console.log(JSON.stringify({ mode: "dry-run", state, release: catalog.release,
      pending: pending.length, sources: pending.map(source => ({ sourceId: source.sourceId, url: source.canonicalUrl, rights: source.rights, intervalDays: source.intervalDays, maxPdfPages: source.maxPdfPages })) }));
    return;
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new CliError("database_required");
  let db: Client;
  try {
    const url = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new CliError("database_invalid");
    db = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 35000 });
  } catch { throw new CliError("database_invalid"); }
  await db.connect();
  try {
    let registered: Awaited<ReturnType<typeof registerPendingAssistanceSources>>;
    try { registered = await registerPendingAssistanceSources(db, catalog, true); }
    catch (error) {
      if (error instanceof Error && error.message === "assistance_registration_conflict") throw new CliError("registration_conflict");
      throw error;
    }
    console.log(JSON.stringify({ mode: "applied", state, release: catalog.release, ...registered }));
  }
  finally { await db.end(); }
}
main().catch((error: unknown) => {
  console.error(error instanceof CliError ? cliMessages[error.code] :
    "Assistance source setup failed. Review the target and input locally; database errors and credentials are not logged.");
  process.exitCode = 1;
});
