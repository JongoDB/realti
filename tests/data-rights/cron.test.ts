import { beforeEach, describe, expect, it, vi } from "vitest";
import { runDataRightsWorker } from "../../lib/data-rights/worker";
import { GET, HEAD, maxDuration, runtime } from "../../app/api/cron/data-rights/route";
vi.mock("../../lib/data-rights/worker", () => ({ runDataRightsWorker: vi.fn() }));
describe("docs/specs/data-rights.md", () => {
  beforeEach(() => { vi.mocked(runDataRightsWorker).mockReset(); process.env.CRON_SECRET = "synthetic-secret"; });
  it("constant-time bearer verification denies unauthorized work and passive HEAD cannot erase", async () => {
    expect((await GET(new Request("https://realti.example/api/cron/data-rights"))).status).toBe(401);
    expect(HEAD().status).toBe(405);
    expect(runDataRightsWorker).not.toHaveBeenCalled();
    expect(runtime).toBe("nodejs"); expect(maxDuration).toBe(300);
  });
  it("gates selection through the worker and returns only fixed errors and counts", async () => {
    const request = () => new Request("https://realti.example/api/cron/data-rights", { headers: { authorization: "Bearer synthetic-secret" } });
    vi.mocked(runDataRightsWorker).mockResolvedValueOnce({ code: "ok", pages: 3, rows: 100, erased: 1 });
    const success = await GET(request());
    expect(await success.json()).toEqual({ code: "ok", pages: 3, rows: 100, erased: 1 });
    expect(success.headers.get("cache-control")).toBe("no-store");
    expect(runDataRightsWorker).toHaveBeenCalledWith({ origin: "https://realti.example" });
    vi.mocked(runDataRightsWorker).mockRejectedValueOnce(new Error("private-locator-canary"));
    const failure = await GET(request());
    expect(failure.status).toBe(503); expect(await failure.json()).toEqual({ code: "retry" });
  });
});
