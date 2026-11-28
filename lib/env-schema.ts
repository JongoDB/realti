import { z } from "zod";
import { validSentryDsn } from "./observability/dsn.ts";
import { parseMailKeyring } from "./email/keys.ts";
import { usdToMicros } from "./state-rules/ai-types.ts";

// Deployed required names, also used by the owner's private pre-deploy inventory.
// Local memory services still require the three core DB/auth variables.
export const requiredEnvNames = [
  "DATABASE_URL", "AUTH_SECRET", "BETTER_AUTH_URL", "SIGNUP_ALLOWLIST", "AUTH_RESEND_KEY", "EMAIL_FROM", "MAIL_HASH_KEY", "MAIL_UNSUBSCRIBE_KEY",
] as const;

type EnvInput = Readonly<Record<string, string | undefined>>;

function url(value: string | undefined): URL | null {
  if (!value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  try { return new URL(value); } catch { return null; }
}

function loopback(hostname: string) {
  const host = hostname.replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host) || host === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host);
}

function postgres(value: string | undefined) {
  const parsed = url(value);
  if (!parsed || !["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || parsed.pathname.length <= 1) return null;
  // pg decodes these fields on first use; malformed escapes must fail before readiness.
  try {
    for (const part of [parsed.username, parsed.password, parsed.hostname, parsed.pathname]) decodeURIComponent(part);
  } catch { return null; }
  return parsed;
}

function authOrigin(value: string, deployed: boolean) {
  const parsed = url(value);
  if (!parsed || !/^https?:\/\/[^@/?#]+\/?$/.test(value) || parsed.username || parsed.password || parsed.pathname !== "/") return false;
  if (deployed && loopback(parsed.hostname)) return false;
  return parsed.protocol === "https:" || (!deployed && parsed.protocol === "http:" && loopback(parsed.hostname) && /:\d+\/?$/.test(value));
}

function sender(value: string) {
  if (/[\r\n\u0000-\u001f\u007f]/.test(value)) return false;
  if (z.email().safeParse(value).success) return true;
  const named = /^[^<>]+ <([^<>]+)>$/.exec(value);
  return !!named && z.email().safeParse(named[1]).success;
}

// This guard deliberately checks only the local harness boundary. Node registration
// uses it before installing adapters, then runs the complete schema before readiness.
export function assertLocalE2E(values: EnvInput) {
  const database = postgres(values.DATABASE_URL);
  const origin = url(values.BETTER_AUTH_URL);
  if (values.VERCEL_ENV !== undefined || values.VERCEL !== undefined || values.E2E !== "1" || !database || !loopback(database.hostname) ||
      !origin || !authOrigin(values.BETTER_AUTH_URL!, false) || !loopback(origin.hostname) ||
      // pg connection query parameters must not redirect a loopback fixture elsewhere.
      [...database.searchParams.keys()].some((name) => !["sslmode"].includes(name))) {
    throw new Error("E2E: requires VERCEL_ENV unset and loopback DATABASE_URL and BETTER_AUTH_URL");
  }
}

const optionalBlank = z.string().optional().transform((value) => value?.trim() ? value : undefined);
const ruleAIBudget = z.string().default("0").refine(value => {
  try { return value !== "" && usdToMicros(value) >= 0; } catch { return false; }
}, "must be exact nonnegative decimal USD with up to six decimal places and safe integer micros");

export const envSchema = z.object({
  DATABASE_URL: z.string().optional(),
  AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  SIGNUP_ALLOWLIST: optionalBlank,
  AUTH_RESEND_KEY: optionalBlank,
  EMAIL_FROM: optionalBlank,
  BLOB_READ_WRITE_TOKEN: optionalBlank,
  // docs/specs/documents.md § Storage at $0: a private store separate from photos, server-only.
  DOCS_BLOB_READ_WRITE_TOKEN: optionalBlank,
  DOCS_UPLOADS_ENABLED: z.string().optional(),
  NEXT_PUBLIC_SENTRY_DSN: optionalBlank,
  MAIL_HASH_KEY: optionalBlank,
  MAIL_UNSUBSCRIBE_KEY: optionalBlank,
  // RLT-32 rollout gate: strict spelling, default off; transactions are always on.
  LISTING_PROVENANCE_ENABLED: z.string().optional(),
  TRUST_DELETION_ENABLED: z.enum(["true", "false"]).optional(),
  TRUST_CLEANUP_ENABLED: z.enum(["true", "false"]).optional(),
  CRON_SECRET: optionalBlank,
  RULES_PRIVATE_USE_SEARCH_ID: optionalBlank.transform(value => value?.trim().toLowerCase()),
  RULES_LIVE_ENABLED: z.enum(["true", "false"]).optional(),
  RULES_AI_RETENTION_PATH: z.enum(["gateway_zdr", "anthropic_zdr"]).optional(),
  RULES_AI_RETENTION_VERIFIED: z.enum(["true", "false"]).optional(),
  RULES_AI_INITIAL_BUDGET_USD: ruleAIBudget,
  RULES_AI_MONTHLY_BUDGET_USD: ruleAIBudget,
  AI_GATEWAY_API_KEY: optionalBlank,
  ANTHROPIC_API_KEY: optionalBlank,
  VERCEL_ENV: z.string().optional(),
  VERCEL: z.string().optional(),
  E2E: z.string().optional(),
  E2E_AUTH_LIMITS: z.string().optional(),
}).superRefine((values, context) => {
  const deployed = values.VERCEL_ENV !== undefined || values.VERCEL !== undefined;
  if (values.TRUST_CLEANUP_ENABLED === "true" && !values.CRON_SECRET) context.addIssue({ code: "custom", path: ["CRON_SECRET"], message: "is required when TRUST_CLEANUP_ENABLED is true" });
  const issue = (name: keyof typeof values, reason: string) => context.addIssue({ code: "custom", path: [name], message: reason });
  if (values.VERCEL !== undefined && values.VERCEL_ENV === undefined) issue("VERCEL_ENV", "is required on Vercel; expose system environment variables");
  if (values.NEXT_PUBLIC_SENTRY_DSN && !validSentryDsn(values.NEXT_PUBLIC_SENTRY_DSN)) issue("NEXT_PUBLIC_SENTRY_DSN", "must be an HTTPS official Sentry ingest DSN without credentials beyond the public key, query or fragment");
  if (!postgres(values.DATABASE_URL)) issue("DATABASE_URL", "must be a PostgreSQL URL with a host and database");
  if (!values.AUTH_SECRET) issue("AUTH_SECRET", "must be nonempty");
  if (!values.BETTER_AUTH_URL || !authOrigin(values.BETTER_AUTH_URL, deployed)) issue("BETTER_AUTH_URL", "must be an HTTPS origin without credentials, path, query or fragment; loopback HTTP with a port is local only");
  if (values.APPLE_TEAM_ID !== undefined && !/^[A-Z0-9]{10}$/.test(values.APPLE_TEAM_ID)) issue("APPLE_TEAM_ID", "must be 10 uppercase letters or digits when provided");
  if (deployed && !values.SIGNUP_ALLOWLIST) issue("SIGNUP_ALLOWLIST", "is required for deployed environments");
  if (values.SIGNUP_ALLOWLIST && !values.SIGNUP_ALLOWLIST.split(",").every((member) => z.email().safeParse(member.trim().toLowerCase()).success)) issue("SIGNUP_ALLOWLIST", "must be a comma-separated list of valid emails");
  const realMail = deployed || !!values.AUTH_RESEND_KEY;
  if (realMail && !values.AUTH_RESEND_KEY) issue("AUTH_RESEND_KEY", "is required for real mail");
  if ((realMail || values.EMAIL_FROM) && (!values.EMAIL_FROM || !sender(values.EMAIL_FROM))) issue("EMAIL_FROM", "must be an email address or Name <address> sender");
  for (const name of ["MAIL_HASH_KEY", "MAIL_UNSUBSCRIBE_KEY"] as const) {
    if (deployed || values[name] !== undefined) {
      try { parseMailKeyring(name, values[name], values.MAIL_HASH_KEY); }
      catch {
        issue(name, name === "MAIL_HASH_KEY"
          ? "must satisfy the versioned mail-keyring rules; placeholder secrets are forbidden"
          : "must satisfy the versioned mail-keyring rules; placeholder secrets and reuse of hash-key secrets are forbidden");
      }
    }
  }
  if (values.RULES_PRIVATE_USE_SEARCH_ID !== undefined && !z.uuid().safeParse(values.RULES_PRIVATE_USE_SEARCH_ID).success) issue("RULES_PRIVATE_USE_SEARCH_ID", "must be a UUID when provided");
  if (values.LISTING_PROVENANCE_ENABLED !== undefined && !["true", "false"].includes(values.LISTING_PROVENANCE_ENABLED)) issue("LISTING_PROVENANCE_ENABLED", "must be true or false");
  if (values.DOCS_UPLOADS_ENABLED !== undefined && !["true", "false"].includes(values.DOCS_UPLOADS_ENABLED)) issue("DOCS_UPLOADS_ENABLED", "must be true or false");
  // Never fall back to the photo store or a public one: deployed uploads need their own private store.
  if (deployed && values.DOCS_UPLOADS_ENABLED === "true" && !values.DOCS_BLOB_READ_WRITE_TOKEN) issue("DOCS_BLOB_READ_WRITE_TOKEN", "is required when DOCS_UPLOADS_ENABLED is true");
  if (values.DOCS_BLOB_READ_WRITE_TOKEN && values.DOCS_BLOB_READ_WRITE_TOKEN === values.BLOB_READ_WRITE_TOKEN) issue("DOCS_BLOB_READ_WRITE_TOKEN", "must be a separate store from photos");
  if (deployed && values.E2E !== undefined) issue("E2E", "is local only; VERCEL_ENV must be unset");
  if (values.E2E === "1" && !deployed) {
    try { assertLocalE2E(values); } catch { issue("E2E", "requires loopback DATABASE_URL and BETTER_AUTH_URL"); }
  }
  if (values.E2E_AUTH_LIMITS !== undefined && (deployed || values.E2E !== "1" || !["on", "off"].includes(values.E2E_AUTH_LIMITS))) issue("E2E_AUTH_LIMITS", "requires guarded local E2E and on or off");
}).transform((values) => ({
  ...values,
  DATABASE_URL: values.DATABASE_URL!,
  AUTH_SECRET: values.AUTH_SECRET!,
  BETTER_AUTH_URL: values.BETTER_AUTH_URL!,
  mailTransport: values.VERCEL_ENV !== undefined || values.AUTH_RESEND_KEY ? "resend" as const : "memory" as const,
  localE2E: values.E2E === "1" && values.VERCEL_ENV === undefined,
  LISTING_PROVENANCE_ENABLED: values.LISTING_PROVENANCE_ENABLED === "true",
  DOCS_UPLOADS_ENABLED: values.DOCS_UPLOADS_ENABLED === "true",
  TRUST_DELETION_ENABLED: values.TRUST_DELETION_ENABLED === "true",
  TRUST_CLEANUP_ENABLED: values.TRUST_CLEANUP_ENABLED === "true",
  RULES_LIVE_ENABLED: values.RULES_LIVE_ENABLED === "true",
  RULES_AI_RETENTION_VERIFIED: values.RULES_AI_RETENTION_VERIFIED === "true",
}));

export type Env = z.output<typeof envSchema>;

export function parseEnv(values: EnvInput): Env {
  const result = envSchema.safeParse(values);
  if (result.success) return result.data;
  // Do not retain the Zod error, its input, or a URL parser's cause.
  throw new Error(`Invalid configuration: ${result.error.issues.map((issue) => `${String(issue.path[0])}: ${issue.message}`).join("; ")}`);
}
