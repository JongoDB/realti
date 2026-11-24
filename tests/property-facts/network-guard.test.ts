import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { access, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";

// docs/specs/ci-hardening.md · RLT-152: simulate the agent parent environment.
vi.stubEnv("NODE_USE_SYSTEM_CA", "1");
afterAll(() => vi.unstubAllEnvs());

describe("docs/specs/ci-hardening.md · RLT-152 / docs/specs/property-facts.md — test network guard", () => {
  it("fails swallowed default-fetch calls, permits explicit fixtures, and re-stubs after unstubAllGlobals", async () => {
    const root = await mkdtemp(join(process.cwd(), "tests/tmp-network-guard-"));
    try {
      const testFile = join(root, "guard.test.ts"), report = join(root, "report.json");
      await writeFile(testFile, `import { it, expect, vi } from "vitest";
it("swallowed default fetch", async () => { await fetch("https://never.invalid/").catch(() => {}); });
it("explicit local fixture", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ local: true })));
  expect(await (await fetch("https://never.invalid/")).json()).toEqual({ local: true });
  vi.unstubAllGlobals();
});
it("guard restored", () => { expect(vi.isMockFunction(globalThis.fetch)).toBe(true); });
`);
      await promisify(execFile)(process.execPath, [resolve("node_modules/vitest/vitest.mjs"), "run", testFile, "--maxWorkers=1", "--reporter=json", "--outputFile", report], {
        timeout: 45_000, env: localNodeEnv({ ...process.env, PROPERTY_FACTS_NETWORK_GUARD_CHILD: "1" }),
      }).catch(async error => {
        if (error.killed) throw new Error("Network guard child Vitest timed out after 45000ms", { cause: error });
        if (error.code !== 1) throw error;
        await access(report).catch(() => { throw error; });
      });
      const result = JSON.parse(await readFile(report, "utf8"));
      expect(result.testResults[0].assertionResults.map((r: { title: string; status: string }) => [r.title, r.status])).toEqual([
        ["swallowed default fetch", "failed"], ["explicit local fixture", "passed"], ["guard restored", "passed"],
      ]);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});
