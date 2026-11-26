import { Client } from "pg";
import { loadAssistanceCatalog } from "../lib/assistance-programs/catalog";
import { pendingSourceRegistrations, registerPendingAssistanceSources } from "../lib/assistance-programs/registration";

// Usage: node --conditions=react-server --import tsx scripts/register-assistance-sources.ts --state PA [--apply]
// Default dry run opens no database connection. Applying requires an explicitly
// supplied DATABASE_URL; only the owner applies this to the shared database.
async function main() {
  const args = process.argv.slice(2);
  const position = args.indexOf("--state"), state = position >= 0 ? args[position + 1] : undefined;
  if (!state || args.some((arg, index) => arg !== "--state" && index !== position + 1 && arg !== "--apply")) throw new Error("Use --state USPS [--apply]");
  const catalog = loadAssistanceCatalog(state);
  if (!catalog) throw new Error("assistance_catalog_not_on_file");
  const pending = pendingSourceRegistrations(catalog);
  if (!args.includes("--apply")) {
    console.log(JSON.stringify({ mode: "dry-run", state, release: catalog.release,
      pending: pending.length, sources: pending.map(source => ({ sourceId: source.sourceId, url: source.canonicalUrl, rights: source.rights, intervalDays: source.intervalDays, maxPdfPages: source.maxPdfPages })) }));
    return;
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("An explicit DATABASE_URL is required with --apply");
  const url = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid DATABASE_URL protocol");
  const db = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 35000 });
  await db.connect();
  try { console.log(JSON.stringify({ mode: "applied", state, release: catalog.release, ...await registerPendingAssistanceSources(db, catalog, true) })); }
  finally { await db.end(); }
}
main().catch(() => { console.error("assistance_source_setup_failed"); process.exitCode = 1; });
