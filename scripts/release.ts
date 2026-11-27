import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const placeholder = "TODO: Write what you'll notice.";
const placeholderTitle = "release";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const groups = ["Breaking changes", "Features", "Fixes", "Docs", "Tests and chores", "Release preparation"] as const;
type Options = { cwd?: string };

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function versionParts(version: unknown): number[] {
  if (typeof version !== "string" || !versionPattern.test(version)) throw new Error("Invalid release version; use patch, minor or X.Y.Z.");
  const parts = version.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error("Invalid release version.");
  return parts;
}

function compareVersions(a: string, b: string) {
  const left = versionParts(a), right = versionParts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function fetchMain(cwd: string) {
  // Do not fetch tags: an earlier production tag can exist only on this Mac.
  git(cwd, "fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main");
}

function tagPresence(cwd: string, tag: string) {
  return {
    local: Boolean(git(cwd, "tag", "--list", tag)),
    remote: Boolean(git(cwd, "ls-remote", "--tags", "--refs", "origin", `refs/tags/${tag}`)),
  };
}

function assertNewTag(cwd: string, tag: string) {
  const { local, remote } = tagPresence(cwd, tag);
  if (local || remote) {
    throw new Error(`${tag} already exists locally or on origin.`);
  }
}

function changelogSection(cwd: string, current: string, version: string) {
  const tags = git(cwd, "tag", "--merged", "HEAD", "--list", "v*").split("\n")
    .filter((tag) => versionPattern.test(tag.slice(1))).sort((a, b) => compareVersions(a.slice(1), b.slice(1)));
  const lastTag = tags.at(-1);
  if (lastTag !== `v${current}`) throw new Error(`Tag v${current} before preparing v${version}.`);
  // NUL delimiters preserve full subjects and bodies, including breaking-change footers.
  const log = git(cwd, "log", `${lastTag}..HEAD`, "--no-merges", "--reverse", "--format=%H%x00%s%x00%b%x00");
  const entries = log ? log.split("\0") : [];
  const grouped = new Map<string, string[]>(groups.map((group) => [group, []]));
  for (let i = 0; i + 2 < entries.length; i += 3) {
    const sha = entries[i].trim(), subject = entries[i + 1], body = entries[i + 2];
    const conventional = /^([a-z]+)(?:\(([^)]+)\))?(!)?:/.exec(subject);
    const type = conventional?.[1];
    const group = conventional?.[3] || /^BREAKING[ -]CHANGE:/m.test(body) ? "Breaking changes"
      : type === "chore" && conventional?.[2] === "release" ? "Release preparation"
      : type === "feat" ? "Features"
      : type === "fix" || type === "perf" ? "Fixes"
      : type === "docs" ? "Docs" : "Tests and chores";
    grouped.get(group)!.push(`- ${subject} ([${sha.slice(0, 7)}](https://github.com/JongoDB/realti/commit/${sha}))`);
  }
  const details = groups.flatMap((group) => {
    const commits = grouped.get(group)!;
    return commits.length ? [`<details>\n<summary>${group} (${commits.length} ${commits.length === 1 ? "commit" : "commits"})</summary>\n\n${commits.join("\n")}\n\n</details>`] : [];
  });
  return `## v${version} — ${placeholderTitle}\n\n### What you'll notice\n\n${placeholder}\n\n${details.join("\n\n")}\n\n`;
}

export function prepareRelease(target: string, { cwd = process.cwd() }: Options = {}) {
  const current = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).version;
  const [major, minor, patch] = versionParts(current);
  const version = target === "minor" ? `${major}.${minor + 1}.0` : target === "patch" ? `${major}.${minor}.${patch + 1}` : target;
  if (versionParts(version)[0] !== 0 || compareVersions(version, current) <= 0) throw new Error("Release version must increase and stay below 1.0 until LAUNCH.");
  if (git(cwd, "status", "--porcelain")) throw new Error("Release preparation needs a clean tree.");
  const branch = `chore/release-v${version}`;
  if (git(cwd, "branch", "--show-current") !== branch) throw new Error(`Release preparation needs branch ${branch}.`);
  fetchMain(cwd);
  if (git(cwd, "rev-parse", "HEAD") !== git(cwd, "rev-parse", "origin/main")) throw new Error("Release branch must be cut from up-to-date origin/main.");
  assertNewTag(cwd, `v${version}`);
  const file = join(cwd, "CHANGELOG.md");
  const previous = readFileSync(file, "utf8");
  const section = changelogSection(cwd, current, version);
  const firstSection = previous.search(/^## /m);
  if (firstSection < 0) throw new Error("CHANGELOG.md has no release section.");
  const releaseFiles = ["package.json", "package-lock.json", "CHANGELOG.md"];
  const originals = releaseFiles.map((name) => ({ name, contents: readFileSync(join(cwd, name)) }));
  try {
    writeFileSync(file, previous.slice(0, firstSection) + section + previous.slice(firstSection));
    execFileSync("npm", ["version", version, "--no-git-tag-version", "--ignore-scripts"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    git(cwd, "commit", "--only", "-m", `chore(release): v${version}`, "--", ...releaseFiles);
  } catch (error) {
    // Restore bytes independently: the failure may be an index lock that blocks Git cleanup.
    for (const { name, contents } of originals) writeFileSync(join(cwd, name), contents);
    try {
      git(cwd, "restore", "--source=HEAD", "--staged", "--", ...releaseFiles);
    } catch {
      // Keep the original error; a locked index may still block its own cleanup.
    }
    throw error;
  }
  return version;
}

// The release's CHANGELOG.md section at that commit, refused while either placeholder remains.
function finishedSection(cwd: string, sha: string, tag: string) {
  const lines = git(cwd, "show", `${sha}:CHANGELOG.md`).split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## ${tag} — `));
  if (start < 0) throw new Error(`CHANGELOG.md needs the ${tag} section.`);
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  const section = lines.slice(start, end < 0 ? undefined : end).join("\n").trim();
  if (lines[start].trim() === `## ${tag} — ${placeholderTitle}`) throw new Error("Replace the release title placeholder before tagging.");
  if (section.includes(placeholder)) throw new Error("Replace the What you'll notice placeholder before tagging.");
  return section;
}

// Read-only, before the owner deploys (docs/specs/visible-version.md): the commit must be an
// unreleased, finished release on origin/main, so every production deploy carries a new version.
// It never contacts production; release:tag checks production after the deploy.
export function checkRelease(commit: string, { cwd = process.cwd() }: Options = {}) {
  if (!/^[a-f0-9]{7,40}$/i.test(commit)) throw new Error("Pass the release commit SHA.");
  let sha: string;
  try {
    sha = git(cwd, "rev-parse", "--verify", "--quiet", `${commit}^{commit}`);
  } catch {
    throw new Error("Pass the release commit SHA.");
  }
  fetchMain(cwd);
  try {
    git(cwd, "merge-base", "--is-ancestor", sha, "origin/main");
  } catch {
    throw new Error("The release commit is not on origin/main.");
  }
  const version = JSON.parse(git(cwd, "show", `${sha}:package.json`)).version;
  versionParts(version);
  const tag = `v${version}`;
  const { local, remote } = tagPresence(cwd, tag);
  if (local || remote) throw new Error(`${tag} is already released. Run release:prepare for the next version before deploying.`);
  finishedSection(cwd, sha, tag);
  return `Deploy ${sha} as ${tag}.`;
}

export async function tagRelease(commit: string, { cwd = process.cwd(), fetchImpl = fetch }: Options & { fetchImpl?: typeof fetch } = {}) {
  if (!/^[a-f0-9]{7,40}$/i.test(commit)) throw new Error("Pass the deployed commit SHA.");
  const sha = git(cwd, "rev-parse", "--verify", `${commit}^{commit}`);
  fetchMain(cwd);
  git(cwd, "merge-base", "--is-ancestor", sha, "origin/main");
  const version = JSON.parse(git(cwd, "show", `${sha}:package.json`)).version;
  versionParts(version);
  const tag = `v${version}`;
  const { local, remote } = tagPresence(cwd, tag);
  if (remote || (local && (git(cwd, "cat-file", "-t", `refs/tags/${tag}`) !== "tag"
    || git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`) !== sha))) {
    throw new Error(`${tag} already exists locally or on origin.`);
  }
  const section = finishedSection(cwd, sha, tag);
  const response = await fetchImpl("https://realti.jondevs.com/api/version", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Production /api/version is unavailable.");
  const deployed = await response.json();
  if (deployed?.appCommit !== sha.slice(0, 7)) throw new Error("Production /api/version does not match the release commit.");
  if (deployed?.appVersion !== version) throw new Error("Production /api/version does not match the release version.");
  const recovery = `${tag} remains local. Run: git push origin refs/tags/${tag}`;
  if (local) throw new Error(recovery);
  // All checks precede the only writes. Push exactly this ref, never other local tags.
  git(cwd, "tag", "--cleanup=verbatim", "-a", tag, "-m", `${tag}\n\n${section}`, sha);
  try {
    git(cwd, "-c", "push.followTags=false", "push", "origin", `refs/tags/${tag}`);
  } catch {
    throw new Error(recovery);
  }
  return tag;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [command, target, ...rest] = process.argv.slice(2);
  void (async () => {
    if (!target || rest.length || !["prepare", "check", "tag"].includes(command)) throw new Error("Usage: release.ts prepare <patch|minor|X.Y.Z> | check <sha> | tag <sha>");
    console.log(command === "prepare" ? prepareRelease(target) : command === "check" ? checkRelease(target) : await tagRelease(target));
  })().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Release failed.");
    process.exitCode = 1;
  });
}
