import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { history, repository, releaseScript, tsx } from "./repository";

describe("docs/specs/native-apps.md", () => {
  it("writes every commit since the last tag into CHANGELOG.md's groups", () => {
    const { cwd, git, commits } = repository({ fullHistory: true });
    const result = spawnSync(process.execPath, [tsx, releaseScript, "prepare", "minor"], { cwd, env: localNodeEnv(), encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const changelog = readFileSync(join(cwd, "CHANGELOG.md"), "utf8");
    expect(changelog.slice(changelog.indexOf("## v0.2.0"))).toBe(history.slice(history.indexOf("## v0.2.0")));
    const section = changelog.slice(0, changelog.indexOf("## v0.2.0"));
    for (const { subject, sha } of commits) {
      expect(section).toContain(`- ${subject} ([${sha.slice(0, 7)}](https://github.com/JongoDB/realti/commit/${sha}))`);
    }
    const groups: Record<string, number[]> = {
      "Breaking changes": [0, 8, 9], Features: [7], Fixes: [1, 2], Docs: [3], "Tests and chores": [4, 5], "Release preparation": [6],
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
