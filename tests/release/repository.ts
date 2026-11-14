import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";

const roots: string[] = [];
export const releaseScript = resolve("scripts/release.ts");
export const tsx = resolve("node_modules/tsx/dist/cli.mjs");
export const history = readFileSync(resolve("CHANGELOG.md"), "utf8");

beforeEach(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

// Every git operation, including tags and the remote, stays inside this fixture.
export function repository({ fullHistory = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "realti-release-"));
  roots.push(root);
  const cwd = join(root, "work");
  const remote = join(root, "origin.git");
  execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
  execFileSync("git", ["clone", remote, cwd], { stdio: "ignore" });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("config", "core.hooksPath", "/dev/null");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.invalid");
  git("checkout", "-b", "main");
  writeFileSync(join(cwd, "package.json"), '{"name":"fixture","version":"0.2.0","private":true}\n');
  writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ name: "fixture", version: "0.2.0", lockfileVersion: 3, requires: true, packages: { "": { name: "fixture", version: "0.2.0" } } }, null, 2) + "\n");
  writeFileSync(join(cwd, "CHANGELOG.md"), history);
  git("add", ".");
  git("commit", "-m", "chore: initial");
  git("tag", "-a", "v0.2.0", "-m", "v0.2.0");
  const subjects = [
    "feat!: replace old contract", "fix: repair sign-in", "perf: batch reads", "docs: describe releases",
    "test: cover a release", "refactor: simplify", "chore(release): v0.2.1", "feat(search): save a home", "fix: change contract", "fix: another contract",
  ];
  const selectedSubjects = fullHistory ? subjects : ["feat: a release fixture"];
  const commits = selectedSubjects.map((subject, i) => {
    writeFileSync(join(cwd, "fixture.txt"), String(i));
    git("add", ".");
    git("commit", "-m", subject, ...(fullHistory && i === 8 ? ["-m", "BREAKING CHANGE: a new contract"] : fullHistory && i === 9 ? ["-m", "BREAKING-CHANGE: another contract"] : []));
    return { subject, sha: git("rev-parse", "HEAD") };
  });
  git("push", "origin", "main"); // Deliberately do not push the reachable release tag.
  git("checkout", "-b", "chore/release-v0.3.0");
  return { cwd, git, commits };
}
