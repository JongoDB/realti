import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { repository } from "./repository";

async function commands() { return import("../../scripts/release"); }

function state(cwd: string, git: (...args: string[]) => string) {
  return [git("rev-parse", "HEAD"), git("status", "--porcelain"), git("tag"), git("ls-remote", "origin"),
    ...["package.json", "package-lock.json", "CHANGELOG.md"].map((file) => readFileSync(join(cwd, file), "utf8"))];
}

function finish(cwd: string, git: (...args: string[]) => string, { keepTitle = false, keepNotice = false } = {}) {
  const file = join(cwd, "CHANGELOG.md");
  let notes = readFileSync(file, "utf8");
  if (!keepNotice) notes = notes.replace("TODO: Write what you'll notice.", "A clear release summary.");
  if (!keepTitle) notes = notes.replace("## v0.3.0 — release", "## v0.3.0 — Better release checks");
  writeFileSync(file, notes);
  git("add", "CHANGELOG.md");
  git("commit", "-m", "docs: finish release notes");
  git("push", "origin", "HEAD:main");
  return git("rev-parse", "HEAD");
}

const production = (sha: string, appVersion = "0.3.0"): typeof fetch => async (url, options) => {
  expect(url).toBe("https://realti.jondevs.com/api/version");
  expect(options?.cache).toBe("no-store");
  return Response.json({ appVersion, appCommit: sha.slice(0, 7), nativeApi: 0, minAppBuild: 0 });
};

describe("docs/specs/native-apps.md", () => {
  for (const [name, alter, error] of [
    ["dirty tree", (r: ReturnType<typeof repository>) => writeFileSync(join(r.cwd, "untracked"), "dirty"), /clean tree/i],
    ["wrong branch", (r: ReturnType<typeof repository>) => r.git("checkout", "-b", "chore/wrong"), /chore\/release-v0.3.0/],
    ["stale origin main", (r: ReturnType<typeof repository>) => r.git("reset", "--hard", "HEAD~1"), /origin\/main/],
    ["commits ahead of main", (r: ReturnType<typeof repository>) => r.git("commit", "--allow-empty", "-m", "chore: extra"), /origin\/main/],
    ["local target tag", (r: ReturnType<typeof repository>) => r.git("tag", "v0.3.0"), /already exists/],
    ["remote-only target tag", (r: ReturnType<typeof repository>) => { r.git("tag", "v0.3.0"); r.git("push", "origin", "refs/tags/v0.3.0"); r.git("tag", "-d", "v0.3.0"); }, /already exists/],
    ["missing reachable tag", (r: ReturnType<typeof repository>) => r.git("tag", "-d", "v0.2.0"), /Tag v0.2.0 before preparing v0.3.0\./],
  ] as const) {
    it(`release:prepare refuses ${name} without changing release files or tags`, async () => {
      const r = repository(); alter(r);
      const before = state(r.cwd, r.git);
      const { prepareRelease } = await commands();
      expect(() => prepareRelease("minor", { cwd: r.cwd })).toThrow(error);
      expect(state(r.cwd, r.git)).toEqual(before);
    });
  }

  for (const target of ["", "major", "banana", "01.2.3", "0.3.0-beta", "0.1.0", "0.2.0", "1.0.0"]) {
    it(`release:prepare refuses invalid or out-of-policy target ${JSON.stringify(target)}`, async () => {
      const r = repository(); const before = state(r.cwd, r.git);
      const { prepareRelease } = await commands();
      expect(() => prepareRelease(target, { cwd: r.cwd })).toThrow(/version|patch|minor/i);
      expect(state(r.cwd, r.git)).toEqual(before);
    });
  }

  it("refuses an untagged current release before preparing the next release", async () => {
    const r = repository();
    r.git("tag", "-d", "v0.2.0");
    r.git("tag", "-a", "v0.1.0", "-m", "v0.1.0", "HEAD~1");
    const before = state(r.cwd, r.git);
    const { prepareRelease } = await commands();
    expect(() => prepareRelease("minor", { cwd: r.cwd })).toThrow("Tag v0.2.0 before preparing v0.3.0.");
    expect(state(r.cwd, r.git)).toEqual(before);
  });

  it.each(["npm version", "locked index", "git commit"])("restores a clean tree when %s fails during preparation", async (failure) => {
    const r = repository();
    const directory = join(r.cwd, "..", failure === "git commit" ? "hooks" : "bin");
    mkdirSync(directory);
    const executable = join(directory, failure === "git commit" ? "pre-commit" : "npm");
    // npm can fail after partially writing both version files. No real npm or Git is replaced outside this fixture.
    writeFileSync(executable, failure === "npm version"
      ? "#!/bin/sh\nprintf 'partial package' > package.json\nprintf 'partial lock' > package-lock.json\nexit 1\n"
      : failure === "locked index" ? "#!/bin/sh\nprintf 'partial package' > package.json\nprintf 'partial lock' > package-lock.json\ntouch .git/index.lock\nexit 0\n"
      : "#!/bin/sh\nexit 1\n");
    chmodSync(executable, 0o755);
    if (failure !== "git commit") vi.stubEnv("PATH", `${directory}:${process.env.PATH}`);
    else r.git("config", "core.hooksPath", directory);
    const before = state(r.cwd, r.git);
    const { prepareRelease } = await commands();
    expect(() => prepareRelease("minor", { cwd: r.cwd })).toThrow(failure === "locked index" ? /index.lock/ : undefined);
    expect(state(r.cwd, r.git)).toEqual(before);
  });

  it.each(["patch", "0.2.1"])("prepares %s without creating or pushing a tag", async (target) => {
    const r = repository(); r.git("checkout", "-b", "chore/release-v0.2.1");
    const { prepareRelease } = await commands();
    prepareRelease(target, { cwd: r.cwd });
    expect(JSON.parse(readFileSync(join(r.cwd, "package.json"), "utf8")).version).toBe("0.2.1");
    expect(r.git("tag")).toBe("v0.2.0");
    expect(r.git("ls-remote", "--tags", "origin")).toBe("");
  });

  it("uses the highest reachable version tag, not the nearest or an unreachable tag", async () => {
    const r = repository({ fullHistory: true });
    r.git("tag", "v0.1.9");
    r.git("checkout", "--orphan", "unrelated"); r.git("commit", "--allow-empty", "-m", "feat: unrelated"); r.git("tag", "v0.9.0");
    r.git("checkout", "chore/release-v0.3.0");
    const { prepareRelease } = await commands(); prepareRelease("minor", { cwd: r.cwd });
    const notes = readFileSync(join(r.cwd, "CHANGELOG.md"), "utf8").split("## v0.2.0")[0];
    expect(notes).toContain("feat!: replace old contract"); expect(notes).not.toContain("feat: unrelated");
  });

  for (const reason of ["not on main", "wrong production commit", "wrong production version", "production unavailable", "bad production JSON", "invalid version", "missing section", "placeholder", "placeholder title", "local tag", "remote tag"] as const) {
    it(`release:tag refuses ${reason} without creating or pushing a tag`, async () => {
      const r = repository(); const { prepareRelease, tagRelease } = await commands();
      prepareRelease("minor", { cwd: r.cwd });
      let sha = finish(r.cwd, r.git, { keepTitle: reason === "placeholder title", keepNotice: reason === "placeholder" });
      if (reason === "not on main") { r.git("commit", "--allow-empty", "-m", "chore: not released"); sha = r.git("rev-parse", "HEAD"); }
      if (reason === "invalid version" || reason === "missing section") {
        writeFileSync(join(r.cwd, reason === "invalid version" ? "package.json" : "CHANGELOG.md"), reason === "invalid version" ? '{"version":"nonsense"}' : "# Changelog\n");
        r.git("add", "."); r.git("commit", "-m", "chore: broken release"); r.git("push", "origin", "HEAD:main"); sha = r.git("rev-parse", "HEAD");
      }
      if (reason === "local tag" || reason === "remote tag") r.git("tag", "v0.3.0");
      if (reason === "remote tag") { r.git("push", "origin", "refs/tags/v0.3.0"); r.git("tag", "-d", "v0.3.0"); }
      const fetchImpl: typeof fetch = reason === "wrong production commit" ? production("0000000") : reason === "wrong production version" ? production(sha, "0.2.0") : reason === "production unavailable" ? async () => new Response("offline", { status: 503 }) : reason === "bad production JSON" ? async () => new Response("no JSON") : production(sha);
      const before = state(r.cwd, r.git);
      await expect(tagRelease(sha, { cwd: r.cwd, fetchImpl })).rejects.toThrow();
      expect(state(r.cwd, r.git)).toEqual(before);
    });
  }

  it("refuses an existing annotated tag at another commit without suggesting it be pushed", async () => {
    const r = repository();
    const { prepareRelease, tagRelease } = await commands();
    prepareRelease("minor", { cwd: r.cwd });
    const sha = finish(r.cwd, r.git);
    r.git("tag", "-a", "v0.3.0", "-m", "another commit", "HEAD~1");
    const before = state(r.cwd, r.git);
    await expect(tagRelease(sha, { cwd: r.cwd, fetchImpl: production(sha) })).rejects.toThrow("v0.3.0 already exists locally or on origin.");
    expect(state(r.cwd, r.git)).toEqual(before);
  });

  it("keeps a failed-push tag and gives the same exact retry command on a rerun", async () => {
    const r = repository();
    const { prepareRelease, tagRelease } = await commands();
    prepareRelease("minor", { cwd: r.cwd });
    const sha = finish(r.cwd, r.git);
    const remote = r.git("remote", "get-url", "origin");
    const hook = join(remote, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const recovery = "v0.3.0 remains local. Run: git push origin refs/tags/v0.3.0";
    await expect(tagRelease(sha, { cwd: r.cwd, fetchImpl: production(sha) })).rejects.toThrow(recovery);
    expect(r.git("cat-file", "-t", "v0.3.0")).toBe("tag");
    expect(r.git("rev-parse", "v0.3.0^{commit}")).toBe(sha);
    expect(r.git("ls-remote", "--tags", "origin")).toBe("");
    const localTag = r.git("rev-parse", "v0.3.0");
    await expect(tagRelease(sha, { cwd: r.cwd, fetchImpl: production(sha) })).rejects.toThrow(recovery);
    expect(r.git("rev-parse", "v0.3.0")).toBe(localTag);
    expect(r.git("ls-remote", "--tags", "origin")).toBe("");
    unlinkSync(hook);
    r.git("push", "origin", "refs/tags/v0.3.0");
    expect(r.git("ls-remote", "--tags", "--refs", "origin")).toBe(`${localTag}\trefs/tags/v0.3.0`);
  });

  it("tags the deployed main commit with its committed notes and pushes only that annotated tag", async () => {
    const r = repository(); const { prepareRelease, tagRelease } = await commands(); prepareRelease("minor", { cwd: r.cwd });
    const sha = finish(r.cwd, r.git);
    // The working files and HEAD need not be the release commit; git show is authoritative.
    r.git("checkout", "main");
    await tagRelease(sha, { cwd: r.cwd, fetchImpl: production(sha) });
    expect(r.git("cat-file", "-t", "v0.3.0")).toBe("tag");
    expect(r.git("rev-parse", "v0.3.0^{commit}")).toBe(sha);
    const message = r.git("for-each-ref", "--format=%(contents)", "refs/tags/v0.3.0");
    expect(message).toContain("v0.3.0\n\n## v0.3.0 —"); expect(message).toContain("A clear release summary.");
    expect(r.git("ls-remote", "--tags", "--refs", "origin").split("\n").map((line) => line.split("\t")[1])).toEqual(["refs/tags/v0.3.0"]);
  });
});
