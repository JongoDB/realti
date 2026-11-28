import type { NextConfig } from "next";
import { buildVersion } from "./scripts/build-version";
import { assertLocalE2E, parseEnv } from "./lib/env-schema";
import { validSentryDsn } from "./lib/observability/dsn";

const versionEnv = buildVersion();

if (process.env.VERCEL_ENV !== undefined || process.env.VERCEL !== undefined) {
  const env = parseEnv(process.env);
  const label = env.VERCEL_ENV === "production" ? "production" : env.VERCEL_ENV === "preview" ? "preview" : env.VERCEL_ENV === "development" ? "development" : "deployed";
  console.info(`configuration validated (${label})`);
}

// A single synthetic loopback ingest is allowed only in a validated local test
// build. Ordinary server/browser bundles retain the official-host-only parser.
const testDsn = process.env.E2E_OBSERVABILITY === "1" ? process.env.NEXT_PUBLIC_SENTRY_DSN : undefined;
if (testDsn) {
  assertLocalE2E(process.env);
  if (!/^http:\/\/[a-f0-9]{32}@127\.0\.0\.1:55[0-9]{3}\/1$/.test(testDsn)) throw new Error("E2E_OBSERVABILITY: requires the local fake ingest");
}

const isDev = process.env.NODE_ENV === "development";
const localE2E = process.env.E2E === "1" && process.env.VERCEL_ENV === undefined;
if (localE2E) assertLocalE2E(process.env);
const configuredDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const reportingDsn = configuredDsn?.trim() ? configuredDsn : undefined;
if (reportingDsn && !testDsn && !validSentryDsn(reportingDsn)) {
  throw new Error("NEXT_PUBLIC_SENTRY_DSN: invalid DSN");
}
const connectSources = ["'self'", "https://vercel.com/api/blob/",
  ...(reportingDsn ? [new URL(reportingDsn).origin] : []),
  ...(isDev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : []),
];
// Static, without nonces: inline Next scripts/styles remain allowed as specified.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://photos.zillowstatic.com https://ssl.cdn-redfin.com https://ap.rdcpix.com",
  "font-src 'self'",
  `connect-src ${connectSources.join(" ")}`,
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  "frame-src 'none'", "worker-src 'self'", "media-src 'none'", "manifest-src 'self'",
  ...(!isDev && !localE2E ? ["upgrade-insecure-requests"] : []),
].join("; ") + ";";

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  images: { contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox; frame-ancestors 'none';" },
  env: { ...versionEnv, REALTI_ENVIRONMENT: ["production", "preview", "development"].includes(process.env.VERCEL_ENV ?? "") ? process.env.VERCEL_ENV! : "local" },
  // The dev "N" badge covers the phone tab bar's Homes tab in e2e runs and screenshots. Compile
  // and runtime errors still show.
  devIndicators: false,
  // Compile local fixture modules only in the guarded browser harness. The
  // loaders run at build time; production code never imports test fixtures.
  ...(process.env.E2E === "1" && process.env.VERCEL_ENV === undefined ? {
    turbopack: { rules: {
      "page.tsx": [
        {
          condition: { all: [{ not: "foreign" }, { path: /(^|\/)app\/%5F_e2e\/observability\/page\.tsx$/ }] },
          loaders: ["./tests/ui/observability-loader.cjs"], as: "*.js",
        },
        {
          condition: { all: [{ not: "foreign" }, { path: /(^|\/)app\/%5F_e2e\/request-policies\/page\.tsx$/ }] },
          loaders: ["./tests/ui/request-policy-loader.cjs"], as: "*.js",
        },
      ],
      ...(testDsn ? { "dsn.ts": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)lib\/observability\/dsn\.ts$/ }] },
        loaders: [{ loader: "./tests/ui/observability-loader.cjs", options: { dsn: testDsn } }], as: "*.js",
      } } : {}),
      "client.ts": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)lib\/db\/client\.ts$/ }] },
        loaders: ["./tests/ui/query-counter-loader.cjs"], as: "*.js",
      },
      "resolve-home.ts": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)lib\/property-facts\/resolve-home\.ts$/ }] },
        loaders: ["./tests/ui/query-counter-loader.cjs"], as: "*.js",
      },
      "local-mailer.ts": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)lib\/email\/local-mailer\.ts$/ }] },
        loaders: ["./tests/ui/local-mailer-loader.cjs"], as: "*.js",
      },
      "sources.ts": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)lib\/property-facts\/sources\.ts$/ }] },
        loaders: ["./tests/ui/property-facts-catalog-loader.cjs"], as: "*.js",
      },
    } },
  } : {}),
  // Next 16.4's upgrade Insight otherwise overlays the phone vote buttons even with
  // devIndicators off. E2E exercises the app; ordinary dev/build keep security reminders.
  experimental: { agentUpgrade: process.env.E2E === "1" ? false : "security" },
  // docs/specs/documents.md (RLT-60a-2): PDF checks run PDF.js in a worker_threads worker loaded from
  // lib/documents/pdf/worker.mjs. Keep PDF.js out of the server bundle and ship the worker files.
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: { "/api/documents/complete": ["./lib/documents/pdf/*.mjs", "./node_modules/pdfjs-dist/legacy/build/pdf.mjs", "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"] },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
