import { describe, expect, it } from "vitest";
import { FirecrawlSourceIngestor } from "../../lib/state-rules/providers/firecrawl";
import { publicPdf } from "./source-fixtures";

describe("docs/specs/state-rules.md: scheduler distinguishes rejected rate limits", () => {
  it("reports retryable HTTP 429 as known zero while distinguishing account rejection", async () => {
    const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-only", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
    const limits = { maxBytes: 20_000_000, maxTextBytes: 1_000_000, maxPages: 50, timeoutMs: 30000 };
    for (const status of [400, 401, 402, 429]) {
      const ingestor = new FirecrawlSourceIngestor(env, async () => new Response("not executed", { status }));
      expect(await ingestor.fetch(publicPdf, limits)).toEqual({ ok: false, code: status === 429 ? "provider_service_unavailable" : [401,402].includes(status) ? "provider_account_unavailable" : "provider_http_error", credits: 0 });
    }
  });
});
