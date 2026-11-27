import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { releaseScript, repository, tsx } from "./repository";

async function commands() { return import("../../scripts/release"); }

function state(cwd: string, git: (...args: string[]) => string) {
  return [git("rev-parse", "HEAD"), git("status", "--porcelain"), git("tag"), git("ls-remote", "--tags", "origin"),
    ...["package.json", "package-lock.json", "CHANGELOG.md"].map((file) => readFileSync(join(cwd, file), "utf8"))];
}

// Prepares v0.3.0 in the fixture and lands it on origin/main, optionally leaving a placeholder.
async function prepared({ keepTitle = false, keepNotice = false } = {}) {
  const r = repository();
  const { prepareRelease } = await commands();
  prepareRelease("minor", { cwd: r.cwd });
  const file = join(r.cwd, "CHANGELOG.md");
  let notes = readFileSync(file, "utf8");
  if (!keepNotice) notes = notes.replace("TODO: Write what you'll notice.", "A clear release summary.");
  if (!keepTitle) notes = notes.replace("## v0.3.0 — release", "## v0.3.0 — Better release checks");
  writeFileSync(file, notes);
  r.git("commit", "--allow-empty", "-am", "docs: finish release notes");
  r.git("push", "origin", "HEAD:main");
  return { ...r, sha: r.git("rev-parse", "HEAD") };
}

describe("docs/specs/visible-version.md", () => {
  it("release:check refuses a version that is already tagged", async () => {
    const r = repository();
    const sha = r.git("rev-parse", "origin/main");
    const before = state(r.cwd, r.git);
    const { checkRelease } = await commands();
    expect(() => checkRelease(sha, { cwd: r.cwd })).toThrow("v0.2.0 is already released. Run release:prepare for the next version before deploying.");
    expect(state(r.cwd, r.git)).toEqual(before);
  });

  it("release:check refuses a version tagged only on origin", async () => {
    const r = await prepared();
    r.git("tag", "v0.3.0", r.sha); r.git("push", "origin", "refs/tags/v0.3.0"); r.git("tag", "-d", "v0.3.0");
    const { checkRelease } = await commands();
    expect(() => checkRelease(r.sha, { cwd: r.cwd })).toThrow("v0.3.0 is already released.");
  });

  it("release:check accepts a finished, untagged release commit on origin/main without writing or calling production", async () => {
    const r = await prepared();
    const before = state(r.cwd, r.git);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { checkRelease } = await commands();
    expect(checkRelease(r.sha.slice(0, 7), { cwd: r.cwd })).toBe(`Deploy ${r.sha} as v0.3.0.`);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state(r.cwd, r.git)).toEqual(before);
  });

  for (const [reason, options, error] of [
    ["the generic title", { keepTitle: true }, "Replace the release title placeholder before tagging."],
    ["the notice placeholder", { keepNotice: true }, "Replace the What you'll notice placeholder before tagging."],
  ] as const) {
    it(`release:check refuses ${reason}`, async () => {
      const r = await prepared(options);
      const { checkRelease } = await commands();
      expect(() => checkRelease(r.sha, { cwd: r.cwd })).toThrow(error);
    });
  }

  it("release:check refuses a version with no changelog section", async () => {
    const r = await prepared();
    writeFileSync(join(r.cwd, "CHANGELOG.md"), readFileSync(join(r.cwd, "CHANGELOG.md"), "utf8").replace("## v0.3.0 — ", "## Unreleased — "));
    r.git("commit", "-am", "docs: drop the section"); r.git("push", "origin", "HEAD:main");
    const { checkRelease } = await commands();
    expect(() => checkRelease(r.git("rev-parse", "HEAD"), { cwd: r.cwd })).toThrow("CHANGELOG.md needs the v0.3.0 section.");
  });

  it("release:check refuses a commit that is not on origin/main", async () => {
    const r = await prepared();
    r.git("commit", "--allow-empty", "-m", "chore: not merged");
    const { checkRelease } = await commands();
    expect(() => checkRelease(r.git("rev-parse", "HEAD"), { cwd: r.cwd })).toThrow("The release commit is not on origin/main.");
  });

  for (const sha of ["", "main", "xyz1234", "abc12"]) {
    it(`release:check refuses ${JSON.stringify(sha)} as a SHA`, async () => {
      const r = repository();
      const { checkRelease } = await commands();
      expect(() => checkRelease(sha, { cwd: r.cwd })).toThrow("Pass the release commit SHA.");
    });
  }

  it("npm run release:check prints the deploy line", async () => {
    const r = await prepared();
    const out = execFileSync(process.execPath, [tsx, releaseScript, "check", r.sha], { cwd: r.cwd, encoding: "utf8" });
    expect(out.trim()).toBe(`Deploy ${r.sha} as v0.3.0.`);
  });
});
