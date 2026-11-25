import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
async function configuredPolicy(mode: "production" | "development", dsn = "", local = false) {
  vi.stubEnv("NODE_ENV", mode);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", dsn);
  vi.stubEnv("E2E", local ? "1" : undefined);
  vi.stubEnv("E2E_OBSERVABILITY", local && dsn ? "1" : undefined);
  vi.resetModules();
  const { default: config } = await import("../../next.config");
  expect(config.images?.contentSecurityPolicy).toBe("script-src 'none'; frame-src 'none'; sandbox; frame-ancestors 'none';");
  const rules = await config.headers!();
  const rule = rules.find(rule => rule.source === "/(.*)")!;
  expect(rules.flatMap(rule => rule.headers.filter(header => /^(?:content-security-policy|strict-transport-security)$/i.test(header.key)))).toHaveLength(2);
  const header = (name: string) => rule.headers.find(header => header.key.toLowerCase() === name)?.value;
  expect(header("strict-transport-security")).toBe("max-age=31536000");
  expect(header("strict-transport-security")).not.toMatch(/includeSubDomains|preload/i);
  expect(header("x-frame-options")).toBe("DENY");
  return header("content-security-policy")!;
}

describe("docs/specs/ci-hardening.md · RLT-29 static security policy", () => {
  it("uses exactly the production sources without nonces, eval, wildcard or reporting endpoint", async () => {
    expect(await configuredPolicy("production")).toBe([
      "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://photos.zillowstatic.com https://ssl.cdn-redfin.com https://ap.rdcpix.com",
      "font-src 'self'", "connect-src 'self' https://vercel.com/api/blob/", "object-src 'none'", "base-uri 'self'",
      "form-action 'self'", "frame-ancestors 'none'", "frame-src 'none'", "worker-src 'self'", "media-src 'none'",
      "manifest-src 'self'", "upgrade-insecure-requests",
    ].join("; ") + ";");
  });

  it.each(["o12.ingest.sentry.io", "o12.ingest.us.sentry.io", "o12.ingest.de.sentry.io"])("admits only the configured official ingest origin: %s", async host => {
    const policy = await configuredPolicy("production", `https://publickey@${host}/123`);
    expect(policy).toContain(`connect-src 'self' https://vercel.com/api/blob/ https://${host};`);
    expect(policy).not.toMatch(/publickey|sentry\.io\/123|\*/);
  });

  it("rejects a configured off-list ingest rather than admitting it to CSP", async () => {
    await expect(configuredPolicy("production", "https://publickey@unexpected.example/123")).rejects.toThrow("NEXT_PUBLIC_SENTRY_DSN");
  });

  it("permits eval and loopback WebSockets only in development", async () => {
    const policy = await configuredPolicy("development");
    expect(policy).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(policy).toContain("ws://localhost:* ws://127.0.0.1:*");
    expect(policy).not.toContain("upgrade-insecure-requests");
  });

  it("admits the validated local fake ingest in production E2E without eval or HTTP upgrading", async () => {
    const policy = await configuredPolicy("production", `http://${"a".repeat(32)}@127.0.0.1:55001/1`, true);
    expect(policy).toContain("connect-src 'self' https://vercel.com/api/blob/ http://127.0.0.1:55001;");
    expect(policy).not.toMatch(/unsafe-eval|upgrade-insecure-requests|nonce-/);
  });
});
