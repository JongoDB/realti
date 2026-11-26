import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureLogStreams } from "../helpers/log-streams";

const db = vi.hoisted(() => ({ create: vi.fn(), connect: vi.fn(), end: vi.fn(), query: vi.fn() }));
const adapter = vi.hoisted(() => ({ run: vi.fn(), provider: vi.fn(), preflight: vi.fn(), env: vi.fn() }));
vi.mock("pg", () => ({ Client: class {
  constructor(options: unknown) { db.create(options); }
  connect = db.connect;
  end = db.end;
  query = db.query;
} }));
vi.mock("../../lib/env", () => ({ getEnv: adapter.env }));
vi.mock("../../lib/state-rules/recrawl", () => ({ runSourceRecrawlBatch: adapter.run }));
vi.mock("../../lib/state-rules/providers/firecrawl", () => ({ FirecrawlSourceIngestor: class {
  readonly kind = "firecrawl";
  constructor(env: unknown) { adapter.provider(env); }
} }));
vi.mock("../../lib/state-rules/source-preflight", () => ({ createPreflight: adapter.preflight }));

import { GET, HEAD, dynamic, maxDuration, runtime } from "../../app/api/cron/state-rules/route";

const request = (authorization = "Bearer synthetic-cron-secret", query = "") => new Request(`https://realti.example/api/cron/state-rules${query}`, {
  headers: { authorization },
});

describe("docs/specs/state-rules.md · RLT-39 cron boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    adapter.env.mockReturnValue({ DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/cron_fixture" });
    adapter.run.mockResolvedValue({ code: "ok", attempted: 8, succeeded: 6, postponed: 1, failed: 1 });
    adapter.preflight.mockReturnValue(async () => { throw new Error("unused_preflight"); });
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
    vi.stubEnv("RULES_LIVE_ENABLED", "true");
    vi.stubEnv("FIRECRAWL_API_KEY", "synthetic-firecrawl-key");
    vi.stubEnv("RULES_FIRECRAWL_CREDIT_CAP", "1000");
  });
  afterEach(() => vi.unstubAllEnvs());

  function unopened() {
    expect(db.create).not.toHaveBeenCalled();
    expect(db.connect).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
    expect(adapter.run).not.toHaveBeenCalled();
    expect(adapter.provider).not.toHaveBeenCalled();
    expect(adapter.preflight).not.toHaveBeenCalled();
    expect(adapter.env).not.toHaveBeenCalled();
  }
  async function fixed(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code });
    unopened();
  }

  it("reserves the existing bounded Node runtime and denies passive HEAD without scheduling", () => {
    expect(runtime).toBe("nodejs");
    expect(maxDuration).toBe(180);
    expect(dynamic).toBe("force-dynamic");
    const response = HEAD();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(response.headers.get("cache-control")).toBe("no-store");
    unopened();
  });

  it.each([undefined, "preview", "development", "Production", ""])("refuses non-production environment %s before any database work", async environment => {
    vi.stubEnv("VERCEL_ENV", environment);
    await fixed(await GET(request()), 503, "unavailable");
  });

  it.each([undefined, "", " \t "])("refuses an absent or blank shared cron secret (%#)", async secret => {
    vi.stubEnv("CRON_SECRET", secret);
    await fixed(await GET(request()), 503, "unavailable");
  });

  it.each(["", "Bearer wrong", "bearer synthetic-cron-secret", "synthetic-cron-secret", `Bearer ${"x".repeat(1000)}`, "Bearer éclair"])("rejects unequal bearer values without length errors (%#)", async authorization => {
    await fixed(await GET(request(authorization)), 401, "unauthorized");
  });

  it.each([
    ["RULES_LIVE_ENABLED", undefined], ["RULES_LIVE_ENABLED", "false"], ["RULES_LIVE_ENABLED", "TRUE"],
    ["FIRECRAWL_API_KEY", undefined], ["FIRECRAWL_API_KEY", " \t "],
    ["RULES_FIRECRAWL_CREDIT_CAP", undefined], ["RULES_FIRECRAWL_CREDIT_CAP", "0"],
    ["RULES_FIRECRAWL_CREDIT_CAP", "-1"], ["RULES_FIRECRAWL_CREDIT_CAP", "1.5"],
    ["RULES_FIRECRAWL_CREDIT_CAP", "1000 "], ["RULES_FIRECRAWL_CREDIT_CAP", "9007199254740992"],
  ])("keeps the Firecrawl gate closed for %s=%s", async (name, value) => {
    vi.stubEnv(name, value);
    await fixed(await GET(request()), 200, "disabled");
  });

  it("uses the server clock and bounded worker contract without query overrides or AI credentials", async () => {
    for (const name of ["AI_GATEWAY_API_KEY", "ANTHROPIC_API_KEY", "RULES_AI_RETENTION_PATH", "RULES_AI_RETENTION_VERIFIED", "RULES_AI_INITIAL_BUDGET_USD", "RULES_AI_MONTHLY_BUDGET_USD"]) vi.stubEnv(name, undefined);
    adapter.run.mockResolvedValue({ code: "ok", attempted: 8, succeeded: 6, postponed: 1, failed: 1, sourceId: "private-source-canary", cursor: "private-cursor-canary" });
    const before = Date.now();
    const response = await GET(request(undefined, "?now=1970-01-01&sourceId=arbitrary&limit=999&env=preview"));
    const after = Date.now();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code: "ok", attempted: 8, succeeded: 6, postponed: 1, failed: 1 });
    expect(adapter.run).toHaveBeenCalledTimes(1);
    const [connection, options] = adapter.run.mock.calls[0];
    expect(connection.query).toBe(db.query);
    expect(Object.keys(options).sort()).toEqual(["env", "ingestor", "now", "preflight"]);
    expect(options.now).toBeInstanceOf(Date);
    expect(options.now.getTime()).toBeGreaterThanOrEqual(before);
    expect(options.now.getTime()).toBeLessThanOrEqual(after);
    expect(options.env).toBe(process.env);
    expect(options.ingestor.kind).toBe("firecrawl");
    expect(options.preflight).toBe(adapter.preflight.mock.results[0].value);
    expect(adapter.provider).toHaveBeenCalledWith(process.env);
    expect(db.create).toHaveBeenCalledWith({ connectionString: "postgresql://fixture:fixture@127.0.0.1:1/cron_fixture", connectionTimeoutMillis: 5000, query_timeout: 35000 });
    expect(db.connect).toHaveBeenCalledTimes(1);
    expect(db.end).toHaveBeenCalledTimes(1);
  });

  it.each([["busy", 200], ["disabled", 200], ["provider_unavailable", 200], ["retry", 503]] as const)("returns fixed counts for worker %s and closes its connection", async (code, status) => {
    adapter.run.mockResolvedValue({ code, attempted: 0, succeeded: 0, postponed: 0, failed: 0 });
    const response = await GET(request());
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code, attempted: 0, succeeded: 0, postponed: 0, failed: 0 });
    expect(db.end).toHaveBeenCalledTimes(1);
  });

  it.each(["connect", "worker", "close"])("redacts a %s failure and closes an allocated connection", async failure => {
    const canary = "PRIVATE-source-provider-key-https://private.example.invalid/token";
    const error = new TypeError(canary, { cause: new Error(canary) });
    Object.assign(error, { code: canary, body: canary, response: canary, stack: canary });
    if (failure === "connect") db.connect.mockRejectedValueOnce(error);
    else if (failure === "worker") adapter.run.mockRejectedValueOnce(error);
    else db.end.mockRejectedValueOnce(error);
    const streams = captureLogStreams();
    try {
      const response = await GET(request());
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ code: "retry" });
      expect(db.end).toHaveBeenCalledTimes(1);
      if (failure === "connect") {
        expect(adapter.run).not.toHaveBeenCalled();
        expect(adapter.provider).not.toHaveBeenCalled();
      }
      expect(streams.stdout).not.toHaveBeenCalled();
      expect(streams.stderr).toHaveBeenCalledTimes(1);
      expect(streams.lines()).toHaveLength(1);
      const payload = JSON.parse(streams.lines()[0]);
      expect(payload).toMatchObject({ level: "error", event: "rules.recrawl_failed", msg: "rules recrawl failed", code: "ingestion_failed" });
      expect(payload.error).toEqual({ nodes: [{ id: 0, type: "TypeError", code: "ingestion_failed", message: "TypeError: ingestion_failed", stack: [] }], truncated: false });
      expect(Object.keys(payload).sort()).toEqual(["code", "correlationId", "error", "event", "level", "msg", "release"].sort());
      expect(streams.lines().join("\n")).not.toContain("PRIVATE");
      expect(streams.lines().join("\n")).not.toContain("private.example.invalid");
    } finally { streams.restore(); }
  });

  it("logs only a fixed class and code for an untrusted thrown object", async () => {
    adapter.run.mockRejectedValueOnce({ name: "PRIVATE_CLASS", code: "PRIVATE_CODE", message: "PRIVATE_MESSAGE", body: "PRIVATE_BODY" });
    const streams = captureLogStreams();
    try {
      expect(await (await GET(request())).json()).toEqual({ code: "retry" });
      expect(streams.stdout).not.toHaveBeenCalled();
      expect(streams.stderr).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(streams.lines()[0]);
      expect(payload).toMatchObject({ event: "rules.recrawl_failed", msg: "rules recrawl failed", code: "ingestion_failed", error: { nodes: [{ type: "Error", code: "ingestion_failed", message: "Error: ingestion_failed", stack: [] }] } });
      expect(streams.lines().join("\n")).not.toContain("PRIVATE");
    } finally { streams.restore(); }
  });

});
