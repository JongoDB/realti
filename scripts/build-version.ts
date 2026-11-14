import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

function shortCommit(value: string | undefined) {
  const commit = value?.trim() ?? "";
  return /^[0-9a-f]{7,40}$/i.test(commit) ? commit.slice(0, 7) : "";
}

export function buildVersion({
  cwd = fileURLToPath(new URL("../", import.meta.url)),
  env = process.env,
}: { cwd?: string; env?: Record<string, string | undefined> } = {}) {
  const { version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as { version: string };
  let commit = shortCommit(env.REALTI_COMMIT);
  if (!commit) {
    try {
      commit = shortCommit(readFileSync(join(cwd, "build-commit.txt"), "utf8"));
    } catch {
      // A checkout may not include archive metadata.
    }
  }
  if (!commit) {
    try {
      commit = shortCommit(execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: "pipe" }));
    } catch {
      // An exported source tree may have neither Git nor commit metadata.
    }
  }
  return { REALTI_VERSION: version, REALTI_COMMIT: commit };
}
