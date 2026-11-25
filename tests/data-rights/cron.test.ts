import { captureLogStreams } from "../helpers/log-streams";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "../../lib/log";
import { runDataRightsWorker } from "../../lib/data-rights/worker";
import { GET, HEAD, maxDuration, runtime } from "../../app/api/cron/data-rights/route";
vi.mock("../../lib/log", async importOriginal => {
  const actual = await importOriginal<typeof import("../../lib/log")>();
  return { ...actual,logEvent: vi.fn(actual.logEvent) };
});
vi.mock("../../lib/data-rights/worker", () => ({ runDataRightsWorker: vi.fn() }));
describe("docs/specs/data-rights.md", () => {
  beforeEach(() => { vi.mocked(runDataRightsWorker).mockReset(); process.env.CRON_SECRET = "synthetic-secret"; vi.mocked(logEvent).mockClear(); });
  afterEach(() => vi.restoreAllMocks());
  it("constant-time bearer verification denies unauthorized work and passive HEAD cannot erase", async () => {
    expect((await GET(new Request("https://realti.example/api/cron/data-rights"))).status).toBe(401);
    expect(HEAD().status).toBe(405);
    expect(runDataRightsWorker).not.toHaveBeenCalled();
    expect(runtime).toBe("nodejs"); expect(maxDuration).toBe(300);
  });
  it("gates selection through the worker and returns only fixed errors and counts", async () => {
    const request = () => new Request("https://realti.example/api/cron/data-rights", { headers: { authorization: "Bearer synthetic-secret" } });
    vi.mocked(runDataRightsWorker).mockResolvedValueOnce({ code: "ok", pages: 3, rows: 100, erased: 1,quarantined: 0 });
    const success = await GET(request());
    expect(await success.json()).toEqual({ code: "ok", pages: 3, rows: 100, erased: 1,quarantined: 0 });
    expect(success.headers.get("cache-control")).toBe("no-store");
    expect(runDataRightsWorker).toHaveBeenCalledWith({ origin: "https://realti.example" });
    vi.mocked(runDataRightsWorker).mockRejectedValueOnce(new Error("private-locator-canary"));
    const failure = await GET(request());
    expect(failure.status).toBe(503); expect(await failure.json()).toEqual({ code: "retry" });
  });
  it("returns and awaits one private fixed inventory diagnostic on every quarantined cron run", async () => {
    const request = () => new Request("https://realti.example/api/cron/data-rights",{ headers: { authorization: "Bearer synthetic-secret" } });
    const logs = captureLogStreams();
    const write = logs.stderr;
    const actual = await vi.importActual<typeof import("../../lib/log")>("../../lib/log");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release=resolve; });
    vi.mocked(logEvent).mockImplementationOnce(async (...args) => { await held; await actual.logEvent(...args); });
    vi.mocked(runDataRightsWorker).mockResolvedValue({ code: "inventory",pages: 2,rows: 100,erased: 1,quarantined: 1 });
    let settled = false;
    const response = GET(request()).then(value => { settled=true; return value; });
    try {
      await vi.waitFor(() => expect(logEvent).toHaveBeenCalledTimes(1));
      expect(settled).toBe(false);
    } finally { release(); }
    expect((await response).status).toBe(503);
    expect(await (await response).json()).toEqual({ code: "inventory",quarantined: 1 });
    expect(logEvent).toHaveBeenCalledWith({ level: "error",event: "data_rights.failed",code: "inventory",count: 1,msg: "Data rights inventory quarantined" });
    expect(logs.lines().map(line => JSON.parse(line))).toEqual([
      { level: "error",event: "data_rights.failed",code: "inventory",count: 1,msg: "Data rights inventory quarantined" },
    ]);
    expect(await (await GET(request())).json()).toEqual({ code: "inventory",quarantined: 1 });
    expect(logEvent).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledTimes(2);
    expect(logs.lines()).toHaveLength(2);
  });

  it("includes the quarantine count when a database failure returns retry", async () => {
    vi.mocked(runDataRightsWorker).mockResolvedValueOnce({ code: "database",pages: 0,rows: 0,erased: 0,quarantined: 2 });
    const response = await GET(new Request("https://realti.example/api/cron/data-rights",{ headers: { authorization: "Bearer synthetic-secret" } }));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code: "retry",quarantined: 2 });
  });

  it("reports an unknown count when database failure precedes any lease", async () => {
    const actual = await vi.importActual<typeof import("../../lib/data-rights/worker")>("../../lib/data-rights/worker");
    const { createTestDatabase } = await import("../helpers/db-snapshot.mjs");
    const { drizzle } = await import("drizzle-orm/pglite");
    const client = await createTestDatabase();
    try {
      await client.exec("drop table data_rights_runtime");
      vi.mocked(runDataRightsWorker).mockResolvedValueOnce(await actual.runSearchErasureWorker({
        db: drizzle(client) as unknown as import("../../lib/db/client").AppDatabase,
        authority: { origin: "https://realti.example",projectId: "fixture" },
      }));
      const response = await GET(new Request("https://realti.example/api/cron/data-rights",{ headers: { authorization: "Bearer synthetic-secret" } }));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ code: "retry",quarantined: null });
    } finally { await client.close(); }
  });

  it("preserves an unverified count after lease loss", async () => {
    vi.mocked(runDataRightsWorker).mockResolvedValueOnce({ code: "lease_lost",pages: 0,rows: 0,erased: 0,quarantined: null });
    const response = await GET(new Request("https://realti.example/api/cron/data-rights",{ headers: { authorization: "Bearer synthetic-secret" } }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: "retry",quarantined: null });
  });

});
