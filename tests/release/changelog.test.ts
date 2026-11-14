import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];
const releaseScript = resolve("scripts/release.ts");
const tsx = resolve("node_modules/tsx/dist/cli.mjs");
const history = readFileSync(resolve("CHANGELOG.md"), "utf8");

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

// Every git operation, including tags and the remote, stays inside this fixture.
function repository() {
  const root = mkdtempSync(join(tmpdir(), "realti-release-"));
  roots.push(root);
  const cwd = join(root, "work");
  const remote = join(root, "origin.git");
  execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
  execFileSync("git", ["clone", remote, cwd], { stdio: "ignore" });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.invalid");
  git("checkout", "-b", "main");
  writeFileSync(join(cwd, "package.json"), '{"name":"fixture","version":"0.2.0","private":true}\n');
  execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts"], { cwd, stdio: "ignore" });
  writeFileSync(join(cwd, "CHANGELOG.md"), history);
  git("add", ".");
  git("commit", "-m", "chore: initial");
  git("tag", "-a", "v0.2.0", "-m", "v0.2.0");
  const subjects = [
    "feat!: replace old contract", "fix: repair sign-in", "perf: batch reads", "docs: describe releases",
    "test: cover a release", "refactor: simplify", "chore(release): v0.2.1", "feat(search): save a home", "fix: change contract",
  ];
  const commits = subjects.map((subject, i) => {
    writeFileSync(join(cwd, "fixture.txt"), String(i));
    git("add", ".");
    git("commit", "-m", subject, ...(i === subjects.length - 1 ? ["-m", "BREAKING CHANGE: a new contract"] : []));
    return { subject, sha: git("rev-parse", "HEAD") };
  });
  git("push", "origin", "main"); // Deliberately do not push the reachable release tag.
  git("checkout", "-b", "chore/release-v0.3.0");
  return { cwd, git, commits };
}

describe("docs/specs/native-apps.md", () => {
  it("writes every commit since the last tag into CHANGELOG.md's groups", () => {
    const { cwd, git, commits } = repository();
    const result = spawnSync(process.execPath, [tsx, releaseScript, "prepare", "minor"], { cwd, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const changelog = readFileSync(join(cwd, "CHANGELOG.md"), "utf8");
    expect(changelog.slice(changelog.indexOf("## v0.2.0"))).toBe(history.slice(history.indexOf("## v0.2.0")));
    const section = changelog.slice(0, changelog.indexOf("## v0.2.0"));
    for (const { subject, sha } of commits) {
      expect(section).toContain(`- ${subject} ([${sha.slice(0, 7)}](https://github.com/JongoDB/realti/commit/${sha}))`);
    }
    const groups: Record<string, number[]> = {
      "Breaking changes": [0, 8], Features: [7], Fixes: [1, 2], Docs: [3], "Tests and chores": [4, 5], "Release preparation": [6],
    };
    for (const [group, indices] of Object.entries(groups)) {
      const details = section.split(`<summary>${group} (`)[1]?.split("</details>")[0];
      expect(details, group).toBeDefined();
      let last = -1;
      for (const index of indices) {
        const position = details!.indexOf(commits[index].sha);
        expect(position, group).toBeGreaterThan(last);
        last = position;
      }
    }
    expect(JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).version).toBe("0.3.0");
    expect(JSON.parse(readFileSync(join(cwd, "package-lock.json"), "utf8")).version).toBe("0.3.0");
    expect(git("log", "-1", "--format=%s")).toBe("chore(release): v0.3.0");
    expect(git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").split("\n")).toEqual(["CHANGELOG.md", "package-lock.json", "package.json"]);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("ls-remote", "--tags", "origin")).toBe("");
  });
});
