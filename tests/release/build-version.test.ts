import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { version } from "../../package.json";
import { buildVersion } from "../../scripts/build-version";

const temporaryDirectories: string[] = [];

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "realti-build-version-"));
  temporaryDirectories.push(cwd);
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ version: "0.9.8" }));
  return cwd;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Version test",
      GIT_AUTHOR_EMAIL: "version@example.invalid",
      GIT_COMMITTER_NAME: "Version test",
      GIT_COMMITTER_EMAIL: "version@example.invalid",
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function repository() {
  const cwd = fixture();
  git(cwd, "init", "--initial-branch=main");
  git(cwd, "add", "package.json");
  git(cwd, "commit", "-m", "test fixture");
  return { cwd, commit: git(cwd, "rev-parse", "HEAD") };
}

afterEach(() => {
  for (const cwd of temporaryDirectories.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

describe("docs/specs/native-apps.md", () => {
  it("publishes the root package version in Next's build environment", async () => {
    const { default: config } = await import("../../next.config");
    expect(config.env?.REALTI_VERSION).toBe(version);
    expect(config.env?.REALTI_COMMIT).toMatch(/^(?:[0-9a-f]{7})?$/i);
  });

  it("prefers a valid build variable over the archive commit and Git, shortening to seven characters", () => {
    const { cwd } = repository();
    writeFileSync(join(cwd, "build-commit.txt"), `def5678${"0".repeat(33)}\n`);
    expect(buildVersion({ cwd, env: { REALTI_COMMIT: `  abc1234${"0".repeat(33)}  ` } })).toEqual({
      REALTI_VERSION: "0.9.8", REALTI_COMMIT: "abc1234",
    });
  });

  it.each([undefined, "", "  ", "not-a-sha", "$Format:%H$", "abc123", "a".repeat(41)])(
    "uses the archive commit before Git when the build variable is %j", (value) => {
      const { cwd } = repository();
      writeFileSync(join(cwd, "build-commit.txt"), `def5678${"0".repeat(33)}\n`);
      expect(buildVersion({ cwd, env: { REALTI_COMMIT: value } }).REALTI_COMMIT).toBe("def5678");
    },
  );

  it.each([undefined, "", " \n", "$Format:%H$\n", "not-a-sha"])(
    "falls back to Git when the archive commit is %j", (value) => {
      const { cwd, commit } = repository();
      if (value !== undefined) writeFileSync(join(cwd, "build-commit.txt"), value);
      expect(buildVersion({ cwd, env: {} }).REALTI_COMMIT).toBe(commit.slice(0, 7));
    },
  );

  it("leaves the commit empty without valid metadata or a Git repository", () => {
    const cwd = fixture();
    writeFileSync(join(cwd, "build-commit.txt"), "$Format:%H$\n");
    expect(buildVersion({ cwd, env: {} })).toEqual({ REALTI_VERSION: "0.9.8", REALTI_COMMIT: "" });
  });

  it("retains the archived commit when git archive exports a tree without .git", () => {
    const { cwd } = repository();
    for (const name of ["build-commit.txt", ".gitattributes"]) {
      copyFileSync(new URL(`../../${name}`, import.meta.url), join(cwd, name));
    }
    git(cwd, "add", "build-commit.txt", ".gitattributes");
    git(cwd, "commit", "-m", "archive metadata fixture");
    const commit = git(cwd, "rev-parse", "HEAD");
    const output = fixture();
    const archive = join(output, "source.tar");
    const exported = join(output, "source");
    mkdirSync(exported);
    git(cwd, "archive", "--format=tar", `--output=${archive}`, "HEAD");
    execFileSync("tar", ["-xf", archive, "-C", exported]);
    expect(readFileSync(join(exported, "build-commit.txt"), "utf8")).toBe(`${commit}\n`);
    expect(buildVersion({ cwd: exported, env: {} }).REALTI_COMMIT).toBe(commit.slice(0, 7));
    expect(existsSync(join(exported, ".git"))).toBe(false);
  });
});
