import type { NextConfig } from "next";
import { buildVersion } from "./scripts/build-version";
import { parseEnv } from "./lib/env-schema";

const versionEnv = buildVersion();

if (process.env.VERCEL_ENV !== undefined || process.env.VERCEL !== undefined) {
  const env = parseEnv(process.env);
  const label = env.VERCEL_ENV === "production" ? "production" : env.VERCEL_ENV === "preview" ? "preview" : env.VERCEL_ENV === "development" ? "development" : "deployed";
  console.info(`configuration validated (${label})`);
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  env: versionEnv,
  // The dev "N" badge covers the phone tab bar's Homes tab in e2e runs and screenshots. Compile
  // and runtime errors still show.
  devIndicators: false,
  // Compile local fixture modules only in the guarded browser harness. The
  // loaders run at build time; production code never imports test fixtures.
  ...(process.env.E2E === "1" && process.env.VERCEL_ENV === undefined ? {
    turbopack: { rules: {
      "page.tsx": {
        condition: { all: [{ not: "foreign" }, { path: /(^|\/)app\/%5F_e2e\/request-policies\/page\.tsx$/ }] },
        loaders: ["./tests/ui/request-policy-loader.cjs"], as: "*.js",
      },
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
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
