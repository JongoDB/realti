import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "vitest";
import { spawnSync } from "node:child_process";
import { runSchemaDryRuns, steps, type SchemaRunner } from "../../scripts/release/dry-run-schema.ts";

// RLT-137 / docs/releases/v0.2.0.md. Only the process boundary is fake:
// importing an apply script would risk executing its entry point.
const databaseUrl = "postgresql://fake:fake@invalid.example/release_test";
const scripts = [
  "scripts/apply-home-jurisdictions-schema.ts",
  "scripts/apply-deal-schema.ts",
  "scripts/apply-state-pack-schema.ts",
  "scripts/apply-property-facts-schema.ts",
  "scripts/apply-source-ingestion-schema.ts",
  "scripts/apply-plan-events-schema.ts",
  "scripts/apply-plan-origins-schema.ts",
  "scripts/apply-notification-schema.ts",
  "scripts/apply-search-owner-schema.ts",
  "scripts/apply-data-rights-schema.ts",
  "scripts/apply-rate-limits-schema.ts",
  "scripts/apply-rule-review-schema.ts",
  "scripts/apply-notification-digest-schema.ts",
];
const migrationsByScript = [[11], [12, 13], [14], [15], [16], [17], [18], [19], [20], [21], [22], [23], [24]];

function fakeRunner(failAt = -1, throws = false) {
  const calls: Parameters<SchemaRunner>[] = [];
  const messages: string[] = [];
  const run: SchemaRunner = (...call) => {
    calls.push(call);
    if (calls.length - 1 === failAt) {
      if (throws) throw new Error(databaseUrl);
      return 7;
    }
    return 0;
  };
  return { calls, messages, run, log: (message: string) => messages.push(message) };
}

test("RLT-137: previews every schema in numeric migration order", () => {
  const fake = fakeRunner();
  assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: databaseUrl }, ...fake }), 0);
  const invoked = fake.calls.map(([, args]) => args.at(-1));
  assert.deepEqual(invoked, scripts);
  const applyScripts = readdirSync(new URL("../../scripts/", import.meta.url))
    .filter((name) => /^apply-.*-schema\.ts$/.test(name)).map((name) => `scripts/${name}`).sort();
  assert.deepEqual([...invoked].sort(), applyScripts);
  const orderedMigrations = invoked.flatMap((script) => migrationsByScript[scripts.indexOf(script!)]);
  const actualMigrations = readdirSync(new URL("../../drizzle/", import.meta.url))
    .filter((name) => /^\d{4}_.*\.sql$/.test(name) && Number(name.slice(0, 4)) >= 11)
    .sort().map((name) => Number(name.slice(0, 4)));
  assert.deepEqual(orderedMigrations, actualMigrations);
  assert.equal(fake.messages.at(-1), `All ${scripts.length} offline schema previews completed. Installed schema was not inspected; nothing was applied.`);
});

test("RLT-137: never passes --apply or ambient environment to a child", () => {
  const fake = fakeRunner();
  assert.equal(runSchemaDryRuns({
    env: { DATABASE_URL: databaseUrl, NODE_OPTIONS: "--env-file=.env", PGPASSWORD: "ambient", PATH: "ambient" },
    ...fake,
  }), 0);
  for (const [executable, args, options] of fake.calls) {
    assert.equal(executable, process.execPath);
    assert.ok(!args.includes("--apply"));
    assert.deepEqual(options.env, { DATABASE_URL: databaseUrl });
    assert.equal(options.cwd, new URL("../../", import.meta.url).pathname.replace(/\/$/, ""));
  }
  assert.deepEqual(fake.calls.map(([, args]) => args), [
    ["--conditions=react-server", "--import", "tsx", scripts[0]],
    [scripts[1]],
    ["--import", "tsx", scripts[2]],
    [scripts[3]],
    ["--import", "tsx", scripts[4]],
    ["--import", "tsx", scripts[5]],
    ["--import", "tsx", scripts[6]],
    [scripts[7]],
    ["--import", "tsx", scripts[8]],
    ["--import", "tsx", scripts[9]],
    ["--import", "tsx", scripts[10]],
    ["--import", "tsx", scripts[11]],
    ["--import", "tsx", scripts[12]],
  ]);
  const previewCommands = fake.calls.map(([, args]) => `node ${args.join(" ")}`);
  const runbooks = new URL("../../docs/releases/", import.meta.url);
  for (const name of readdirSync(runbooks).filter((name) => /^v.*\.md$/.test(name))) {
    const runbook = readFileSync(new URL(name, runbooks), "utf8");
    const documentedCommands = runbook.split("\n")
      .map((line) => line.match(/^\s*DATABASE_URL="[^"]*" (node .*apply-.*-schema\.ts)$/)?.[1])
      .filter(Boolean);
    assert.deepEqual(documentedCommands, previewCommands.slice(0, documentedCommands.length),
      `${name}: schema previews must be an in-order prefix of the helper's steps`);
  }
});

test("RLT-137: the first failing step stops later previews and names the failure", () => {
  const fake = fakeRunner(2);
  assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: databaseUrl }, ...fake }), 7);
  assert.deepEqual(fake.calls.map(([, args]) => args.at(-1)), scripts.slice(0, 3));
  assert.match(fake.messages.at(-1)!, /FAILED.*0014.*apply-state-pack-schema\.ts.*7/);
});

test("RLT-137: a runner failure stops without exposing its error or the URL", () => {
  const fake = fakeRunner(0, true);
  assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: databaseUrl }, ...fake }), 1);
  assert.equal(fake.calls.length, 1);
  assert.match(fake.messages.at(-1)!, /FAILED.*0011/);
  assert.ok(!fake.messages.join("\n").includes(databaseUrl));
});

test("RLT-137: missing or blank explicit DATABASE_URL runs no steps", () => {
  for (const value of [undefined, "", "  "]) {
    const fake = fakeRunner();
    assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: value }, ...fake }), 1);
    assert.equal(fake.calls.length, 0);
    assert.match(fake.messages.at(-1)!, /explicit DATABASE_URL/);
  }
});

test("RLT-137: rejects all CLI arguments, including --apply, before any step", () => {
  for (const args of [["--apply"], ["--env-file=.env"], ["unexpected"]]) {
    const fake = fakeRunner();
    assert.equal(runSchemaDryRuns({ args, env: { DATABASE_URL: databaseUrl }, ...fake }), 1);
    assert.equal(fake.calls.length, 0);
    assert.match(fake.messages.at(-1)!, /accepts no arguments/);
  }
});

test("RLT-137: pooled Neon hosts fail before any preview with a fixed credential-free cause", () => {
  for (const value of [
    "postgresql://private-user:private-password@ep-private-pooler.us-east-1.aws.neon.tech/private-db",
    "postgres://private-user:private-password@EP-PRIVATE-POOLER.neon.tech/private-db",
    "postgresql://private-user:private-password@direct.neon.tech/private-db?host=ep-private-pooler.neon.tech",
  ]) {
    const fake = fakeRunner();
    assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: value }, ...fake }), 1);
    assert.equal(fake.calls.length, 0);
    assert.deepEqual(fake.messages, [
      "Neon pooled connections (-pooler) reject startup timeouts and cannot hold session advisory locks. Use a direct (unpooled) URL for the same database, branch and role.",
    ]);
  }
});

test("RLT-137: malformed URLs fail without exposing private connection text", () => {
  const fake = fakeRunner();
  assert.equal(runSchemaDryRuns({ env: { DATABASE_URL: "private-connection-text" }, ...fake }), 1);
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(fake.messages, ["DATABASE_URL must be an explicit PostgreSQL URL; no connection text is printed."]);
});

test("v0.2.0: every real preview runs offline with the helper's exact arguments", () => {
  // invalid.example never resolves; a preview that tried to connect would fail.
  const root = new URL("../../", import.meta.url).pathname;
  for (const step of steps) {
    const result = spawnSync(process.execPath, [...step.args], {
      cwd: root, env: { DATABASE_URL: databaseUrl } as unknown as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000,
    });
    assert.equal(result.status, 0, `${step.migration} ${step.args.at(-1)}: ${result.stderr.split("\n").find((l) => /Error/.test(l)) ?? result.stderr.slice(0, 300)}`);
    assert.match(result.stdout, /dry run/i, step.migration);
  }
}, 300_000);
