// Run explicitly with tsx. Never imports the current evaluator or accesses a DB.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CompatibilityCase } from "./gap-compatibility-cases";

const baseline = "5e79726d50fb402205a1cf52a1156cb5205a406d";
const root = fileURLToPath(new URL("../../", import.meta.url));
const generator = "tests/state-rules/gap-compatibility-cases.ts";
const output = "tests/fixtures/state-packs/gap-compatibility.json";
const sourcePaths = [
  ...["evaluate", "selection", "conditions", "periods", "taxes", "model"].map(name => `lib/state-rules/${name}.ts`),
  "tests/fixtures/state-packs/builders.ts",
  ...["TX", "CA", "MD", "PA", "AL", "MS"].map(state => `tests/fixtures/state-packs/${state}/1.json`),
];
type OriginalEvaluation = { gaps: string[]; conflicts: string[]; readiness: { ready: boolean; fixtureOnly: boolean; gaps: string[] } | null };

async function record() {
  const temp = mkdtempSync(join(tmpdir(), "realti-original-gap-evaluator-"));
  try {
    const sourceBlobs: Record<string, string> = {};
    for (const path of sourcePaths) {
      const target = join(temp, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, execFileSync("git", ["show", `${baseline}:${path}`], { cwd: root }));
      sourceBlobs[path] = execFileSync("git", ["rev-parse", `${baseline}:${path}`], { cwd: root, encoding: "utf8" }).trim();
    }
    const generatorSource = readFileSync(resolve(root, generator), "utf8");
    mkdirSync(dirname(join(temp, generator)), { recursive: true });
    writeFileSync(join(temp, generator), generatorSource);
    symlinkSync(resolve(root, "node_modules"), join(temp, "node_modules"), "dir");
    const { gapCompatibilityCases } = await import(pathToFileURL(join(temp, generator)).href);
    const { createRuleEngine } = await import(pathToFileURL(join(temp, "lib/state-rules/evaluate.ts")).href);
    const { ruleContentHash } = await import(pathToFileURL(join(temp, "lib/state-rules/model.ts")).href);
    const strings: string[] = [], outcomes: object[] = [], cases: [string, number][] = [];
    const stringIds = new Map<string, number>(), outcomeIds = new Map<string, number>();
    const intern = (texts: string[]) => texts.map(text => {
      if (typeof text !== "string") throw new Error("Recording requires ORIGINAL string gaps, not structured evaluator output");
      if (!stringIds.has(text)) { stringIds.set(text, strings.length); strings.push(text); }
      return stringIds.get(text)!;
    });
    for (const input of gapCompatibilityCases() as CompatibilityCase[]) {
      const checks = input.checks === "unchecked" ? [] : input.pack!.rules.map(rule => ({ ruleId: rule.ruleId, version: rule.version, contentHash: ruleContentHash(rule), result: input.checks === "mismatch" ? "mismatch" : "pass" }));
      const result: OriginalEvaluation = createRuleEngine(input.pack ?? [], checks).evaluateRules(input.facts, input.asOf);
      const outcome = { gaps: intern(result.gaps), conflicts: intern(result.conflicts), readiness: result.readiness ? { ready: result.readiness.ready, fixtureOnly: result.readiness.fixtureOnly, gaps: intern(result.readiness.gaps) } : null };
      const key = JSON.stringify(outcome);
      if (!outcomeIds.has(key)) { outcomeIds.set(key, outcomes.length); outcomes.push(outcome); }
      cases.push([input.id, outcomeIds.get(key)!]);
    }
    const provenance = { baseline, evaluator: "Original origin/main string outputs, extracted with git show; no current evaluator imports", sourceBlobs, generator, generatorSha256: createHash("sha256").update(generatorSource).digest("hex") };
    const lines = (entries: unknown[]) => entries.map(entry => `    ${JSON.stringify(entry)}`).join(",\n");
    writeFileSync(resolve(root, output), `{\n  "provenance": ${JSON.stringify(provenance, null, 2).replaceAll("\n", "\n  ")},\n  "strings": [\n${lines(strings)}\n  ],\n  "outcomes": [\n${lines(outcomes)}\n  ],\n  "cases": [\n${lines(cases)}\n  ]\n}\n`);
    console.log(`Recorded ${cases.length} cases, ${strings.length} distinct strings, ${outcomes.length} distinct outcomes from ${baseline}`);
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
record().catch(error => { console.error(error); process.exitCode = 1; });
