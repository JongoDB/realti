import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  // The dev "N" badge covers the phone tab bar's Homes tab in e2e runs and screenshots. Compile
  // and runtime errors still show.
  devIndicators: false,
  // Next 16.4's upgrade Insight otherwise overlays the phone vote buttons even with
  // devIndicators off. E2E exercises the app; ordinary dev/build keep security reminders.
  experimental: { agentUpgrade: process.env.E2E === "1" ? false : "security" },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
