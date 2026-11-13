import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { RulesConnection } from "../../lib/state-rules/persistence";

const { targetClient } = vi.hoisted(() => ({ targetClient: vi.fn() }));
vi.mock("../../scripts/state-pack-script", async importOriginal => ({
  ...await importOriginal<typeof import("../../scripts/state-pack-script")>(),
  isMain: () => true,
  targetClient,
}));

const scripts = [
  { kind: "origins", table: "plan_step_origins", prerequisites: "plans, steps", load: () => import("../../scripts/apply-plan-origins-schema") },
  { kind: "events", table: "plan_events", prerequisites: "plans, steps, deals", load: () => import("../../scripts/apply-plan-events-schema") },
] as const;

// Only the connection boundary is faked; execute the real CLI, schema checks,
// transaction cleanup and error reporter without a database or environment URL.
function connection(table: string, state: "missing" | "drift" | "installed_mismatch") {
  let publicReads = 0;
  const db: RulesConnection = {
    async query<T>(statement: string, params?: unknown[]) {
      let rows: unknown[] = [];
      if (statement.includes("c.relkind IN")) {
        rows = state === "missing" ? [] : ["plans", "steps", "deals"].map(name => ({ name }));
      } else if (statement.includes("AS definition FROM pg_class")) {
        if (params?.[1] === "public") {
          publicReads++;
          rows = state === "installed_mismatch" && publicReads === 1 ? [] : [{ name: table, definition: "unexpected" }];
        } else rows = [{ name: table, definition: "expected" }];
      }
      return { rows: rows as T[] };
    },
  };
  return { ...db, host: "local-test", database: "local-test", connect: async () => {}, end: async () => {} };
}

let originalArgv: string[];
let originalExitCode: typeof process.exitCode;
let errors: MockInstance<typeof console.error>;
beforeEach(() => {
  originalArgv = process.argv;
  originalExitCode = process.exitCode;
  process.exitCode = undefined;
  vi.resetModules();
  targetClient.mockReset();
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
});

async function runCli(script: typeof scripts[number], args: string[]) {
  process.argv = [process.execPath, "owner-schema-script", ...args];
  await script.load();
  await vi.waitFor(() => expect(process.exitCode).toBe(1));
  return errors.mock.calls.flat().join("\n");
}

describe.each(scripts)("docs/specs/plan.md — $kind owner schema error reporting (fix8)", script => {
  it("prints actionable usage errors", async () => {
    expect(await runCli(script, ["--force"])).toContain(`Usage: apply-plan-${script.kind}-schema.ts [--apply]`);
  });

  it("explains that applying requires an explicit database URL", async () => {
    expect(await runCli(script, ["--apply"])).toContain("--apply requires an explicit DATABASE_URL; no .env is loaded");
  });

  it("prints the missing prerequisite names", async () => {
    targetClient.mockReturnValue(connection(script.table, "missing"));
    expect(await runCli(script, ["--apply"])).toContain(`Missing Plan ${script.kind} schema prerequisites: ${script.prerequisites}; stop for owner review`);
  });

  it("explains existing schema drift", async () => {
    targetClient.mockReturnValue(connection(script.table, "drift"));
    expect(await runCli(script, ["--apply"])).toContain(`Unexpected Plan ${script.kind} schema definitions; stop for owner review`);
  });

  it("explains a mismatch after installation", async () => {
    targetClient.mockReturnValue(connection(script.table, "installed_mismatch"));
    expect(await runCli(script, ["--apply"])).toContain(`Installed Plan ${script.kind} definitions do not match`);
  });

  it.each(["Error", "SchemaScriptError"])("redacts driver errors even with name %s", async name => {
    const driverError = Object.assign(new Error("postgresql://owner:synthetic-password@private-host/db"), { name });
    targetClient.mockReturnValue({
      host: "local-test", database: "local-test",
      connect: async () => { throw driverError; },
    });
    const output = await runCli(script, ["--apply"]);
    expect(output).toContain("operation failed");
    expect(output).not.toMatch(/synthetic-password|private-host|postgresql|SchemaScriptError/);
  });
});
