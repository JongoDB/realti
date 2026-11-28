// RLT-137 / docs/releases/v*.md. Offline previews only; never import apply scripts.
// DATABASE_URL=<explicit URL> node --import tsx scripts/release/dry-run-schema.ts
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
const steps = [
  { migration: "0011", args: ["--conditions=react-server", "--import", "tsx", "scripts/apply-home-jurisdictions-schema.ts"] },
  { migration: "0012–0013", args: ["scripts/apply-deal-schema.ts"] },
  { migration: "0014", args: ["--import", "tsx", "scripts/apply-state-pack-schema.ts"] },
  { migration: "0015", args: ["scripts/apply-property-facts-schema.ts"] },
  { migration: "0016", args: ["--import", "tsx", "scripts/apply-source-ingestion-schema.ts"] },
  { migration: "0017", args: ["--import", "tsx", "scripts/apply-plan-events-schema.ts"] },
  { migration: "0018", args: ["--import", "tsx", "scripts/apply-plan-origins-schema.ts"] },
  { migration: "0019", args: ["scripts/apply-notification-schema.ts"] },
  { migration: "0020", args: ["--import", "tsx", "scripts/apply-search-owner-schema.ts"] },
  { migration: "0021", args: ["--import", "tsx", "scripts/apply-data-rights-schema.ts"] },
  { migration: "0022", args: ["--import", "tsx", "scripts/apply-rate-limits-schema.ts"] },
  { migration: "0023", args: ["--import", "tsx", "scripts/apply-rule-review-schema.ts"] },
  { migration: "0024", args: ["--import", "tsx", "scripts/apply-notification-digest-schema.ts"] },
  { migration: "0025", args: ["--import", "tsx", "scripts/apply-listing-site-controls-schema.ts"] },
] as const;

export type SchemaRunner = (
  executable: string,
  args: readonly string[],
  options: { cwd: string; env: { DATABASE_URL: string } },
) => number;

const spawnPreview: SchemaRunner = (executable, args, options) => {
  const result = spawnSync(executable, args, {
    ...options,
    // Next globally requires NODE_ENV in ProcessEnv. This standalone child
    // intentionally receives only DATABASE_URL, which Node itself permits.
    env: options.env as unknown as NodeJS.ProcessEnv,
    stdio: "inherit",
    shell: false,
  });
  return result.error ? 1 : (result.status ?? 1);
};

export function runSchemaDryRuns({
  args = [],
  env = process.env,
  run = spawnPreview,
  log = console.log,
}: {
  args?: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
  run?: SchemaRunner;
  log?: (message: string) => void;
} = {}): number {
  if (args.length) {
    log("Schema preview accepts no arguments; --apply is never supported.");
    return 1;
  }
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl?.trim()) {
    log("An explicit DATABASE_URL is required; no .env files are loaded.");
    return 1;
  }
  let target: URL;
  try {
    target = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(target.protocol)) throw new Error();
  } catch {
    log("DATABASE_URL must be an explicit PostgreSQL URL; no connection text is printed.");
    return 1;
  }
  // Check both the URL hostname and pg's explicit host query override. Parsing
  // is offline; diagnostics must never interpolate connection-string content.
  if ([target.hostname, ...target.searchParams.getAll("host")].some((host) => host.toLowerCase().includes("-pooler"))) {
    log("Neon pooled connections (-pooler) reject startup timeouts and cannot hold session advisory locks. Use a direct (unpooled) URL for the same database, branch and role.");
    return 1;
  }
  for (const [index, step] of steps.entries()) {
    const name = `${step.migration} ${step.args.at(-1)}`;
    log(`[${index + 1}/${steps.length}] DRY RUN ${name}`);
    let status: number;
    try {
      // An absolute Node executable needs no inherited PATH. In particular,
      // NODE_OPTIONS, PG* defaults and env-file loaders cannot reach children.
      status = run(process.execPath, [...step.args], { cwd: root, env: { DATABASE_URL: databaseUrl } });
    } catch {
      log(`FAILED ${name}: process could not run. No later steps started.`);
      return 1;
    }
    if (status !== 0) {
      log(`FAILED ${name}: exit ${status}. No later steps started.`);
      return status;
    }
  }
  log(`All ${steps.length} offline schema previews completed. Installed schema was not inspected; nothing was applied.`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = runSchemaDryRuns({ args: process.argv.slice(2) });
}
