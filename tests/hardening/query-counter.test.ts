import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";

// docs/specs/ci-hardening.md · RLT-152: simulate the agent parent environment.
vi.stubEnv("NODE_USE_SYSTEM_CA", "1");
afterAll(() => vi.unstubAllEnvs());

describe("docs/specs/ci-hardening.md · RLT-31 / RLT-152 isolated counter transport", () => {
  it("uses an available loopback port in 55000–55999 and avoids an occupied listener", async () => {
    const occupied = createServer();
    await new Promise<void>((resolve, reject) => {
      let port = 55360;
      const retry = (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && port <= 55999) occupied.listen(port++, "127.0.0.1");
        else reject(error);
      };
      occupied.on("error", retry);
      occupied.once("listening", () => { occupied.off("error", retry); resolve(); });
      occupied.listen(port++, "127.0.0.1");
    });
    const address = occupied.address();
    if (!address || typeof address === "string") throw new Error("missing local fixture port");
    const directory = await mkdtemp(join(tmpdir(), "realti-counter-test-"));
    try {
      const code = `
        import { readFile } from "node:fs/promises";
        import { queryLogger } from ${JSON.stringify(new URL("../ui/query-counter.mjs", import.meta.url).href)};
        queryLogger.logQuery("select 1");
        let port;
        for (let attempt = 0; attempt < 100; attempt++) {
          try { ({ port } = JSON.parse(await readFile(process.env.E2E_QUERY_COUNTER_FILE, "utf8"))); break; }
          catch { await new Promise(resolve => setTimeout(resolve, 10)); }
        }
        const result = await fetch("http://127.0.0.1:" + port + "/counts").then(response => response.json());
        if (port < 55000 || port > 55999 || port === ${address.port} || result.selects !== 1 || result.total !== 1) process.exit(2);
        process.exit(0);
      `;
      const result = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], {
        timeout: 5000,
        env: localNodeEnv({ ...process.env, E2E: "1", VERCEL_ENV: undefined, E2E_DB_PORT: String(address.port - 1),
          DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/fixture", BETTER_AUTH_URL: "http://localhost:3339",
          E2E_QUERY_COUNTER_FILE: join(directory, "counter.json") }),
      });
      expect(result.stdout).toBe("");
    } finally {
      await new Promise<void>(resolve => occupied.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  });
});
