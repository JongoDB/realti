# Visible version and a release on every production deploy (RLT-188)

Builds on [Versioned releases](native-apps.md#versioning) (RLT-141, PR #49). It
does not replace it. `package.json` stays the only version source. The build
still injects `REALTI_VERSION` and `REALTI_COMMIT`. `GET /api/version` keeps its
four fields, needs no session, and sends `cache-control: no-store`.

## Problem

Jon wants to see when an update reaches production (2026-11-27, 4:33 PM CT).
Today that fails for three reasons:

1. **The label is hidden.** "Realti 0.2.0 · abc1234" appears only at the end of
   Account, after sign-in. Nobody looks there.
2. **Releases are not happening.** `package.json` has said `0.2.0` since RLT-137
   (2026-11-14), with 361 commits merged after the v0.2.0 release base. No `v*`
   tag exists locally or on `origin`. `release:prepare` refuses to run without a
   `v<current>` tag ("Tag v0.2.0 before preparing v0.3.0."), so nobody can use it
   today. A deploy of a new commit can also reuse a version that is already
   live, and nothing catches that before the deploy.
3. **Production is behind.** `https://realti.jondevs.com/api/version` returned
   404 on 2026-11-27 at 4:38 PM CT. Production runs a build from before PR #49.
   This spec does not deploy. The next release deploy fixes it.

## Observable behavior

### Where the version shows

The label text is unchanged: `Realti {version} · {shortSha}`, or
`Realti {version}` when the build has no commit (`accountCopy.version`). It is
small and muted (`text-sm text-muted`), and it is never a link or a button.

| Place | Who sees it | Viewports |
|---|---|---|
| **Sign-in and other pre-sign-in pages** (`/login`, `/invite/*`, `/app/sign-in`: everything inside `AuthShell`). The last line of the page column, under the form. | Anyone, before sign-in | Phone and desktop |
| **Account menu** (the avatar menu in the phone header, the desktop nav and the site header). The last row, under Sign out and a separator. Not focusable, not a menu item, so arrow keys skip it. | Every signed-in user on every everyday screen (Homes, Brief, Offers, Plan, the switcher, Account), one tap away | Phone and desktop. Left out (with its separator) when the viewport is under 500px tall, such as a phone in landscape: there the menu would clip it. Account and sign-in still show it. |
| **Account** (unchanged). The last line, followed by the iPhone app line in the app. | Signed-in user | Phone and desktop |

The label never causes horizontal scrolling at 390px and never covers the form,
the tab bar or the vote bar. The open account menu keeps clear of the phone tab bar
and measures it again when the window or the bar changes size.

### Release discipline

**Every production deploy is a release.** Production is deployed only from
a release commit: a commit on `origin/main` whose `package.json` version has no
tag yet and whose `CHANGELOG.md` has a finished section for that version.

New read-only command, run before the deploy:
**`npm run release:check -- <sha>`** (`scripts/release.ts check`). It:

1. Needs a 7–40 character hex SHA that names a commit. It fetches `origin/main`
   without tags (as `release:tag` does) and requires the SHA to be on it.
2. Reads `package.json` at that commit (`git show`) and requires a valid `0.y.z`
   version.
3. Refuses when `v<version>` already exists locally or on `origin`:
   "v0.2.0 is already released. Run release:prepare for the next version before
   deploying."
4. Refuses when `CHANGELOG.md` at that commit has no `## v<version> — ` section,
   or still has the generic title or the "What you'll notice" placeholder (the
   same messages as `release:tag`).
5. On success prints `Deploy <full sha> as v<version>.` and exits 0. It writes
   nothing, creates no tag, and never contacts production.

`release:prepare` and `release:tag` keep their current behavior.

### Runbook and who deploys

Jon decided on 2026-11-27 (329a): **Daisy, the ops agent, deploys production
after each merged, Checker-passed PR**, with a version bump, a `CHANGELOG.md`
section and a `vX.Y.Z` tag per release. Merging still deploys nothing
automatically. Coding sessions never deploy. Migrations still need the owner's OK,
and nobody runs `npm run db:migrate`.

`docs/releases/README.md` (new) holds the repeatable steps: `release:prepare` on
`chore/release-vX.Y.Z`, the release PR, `release:check`, `git archive`, the exact
Vercel CLI commands for beta then production (project `realti`, scope `jongodb`,
built by Vercel, not `--prebuilt`), the `/api/version` check, then `release:tag`.
It also says how the version gets in: `REALTI_VERSION` from `package.json`, and
`REALTI_COMMIT` from `build-commit.txt`, which `git archive` fills through
`export-subst`. `AGENTS.md` § Deploys and the `native-apps.md` checklist point to it.

## Decisions

| Decision | Why |
|---|---|
| Sign-in page plus the account menu, not a footer on every screen. | The phone screens already end in a tab bar or a vote bar. A footer there adds clutter and can collide with them. Sign-in shows the version with no sign-in at all. The account menu exists on every signed-in screen, on phone and desktop. |
| The label is plain text, not a link to `/api/version` or the changelog. | Nothing to tap by mistake. Copying the text is enough for a bug report. |
| Vercel builds the upload (no `--prebuilt`). | A local build would need production variables on disk; `vercel env pull` and `.env` copies stay forbidden. |
| `release:check` refuses instead of bumping. | Bumping needs a reviewed PR (`release:prepare`). A deploy-time bump would ship a commit nobody reviewed. |
| `release:check` does not call production. | It runs before the deploy. `release:tag` already checks production after the deploy. |
| **Bootstrap: the next deploy is `v0.2.0`, from current `main`** (recommended; see Open question A). | `main` already says `0.2.0`, and `v0.2.0` was never deployed or tagged. The old v0.2.0 release commit (7cb7b89, PR before #49) has no `/api/version`, so `release:tag` could never verify it. Shipping current `main` as v0.2.0 makes `release:tag v0.2.0` work, and then `release:prepare` works for v0.3.0 onward. |

## Open questions (for Jon or Daisy)

**A. First release after this lands** (Daisy runs it).
- **A1 (recommended).** v0.2.0 catch-up from current `main`. Claude opens a
  `chore/release-v0.2.0` PR that rewrites the v0.2.0 CHANGELOG section to cover
  `a9b9f79..<release sha>` (it currently stops at `20beb6e` and says #41 and #42
  belong to v0.3.0), folds in "Unreleased", and updates `docs/releases/v0.2.0.md`
  to name the new release commit. Daisy then deploys it and runs
  `release:tag`.
- **A2.** Deploy the old v0.2.0 commit first. It has no `/api/version`, so it can't
  be tagged by `release:tag` and still shows no version. Not recommended.
- **A3.** Tag v0.2.0 retroactively on an undeployed commit and release v0.3.0
  next. That breaks the rule that a tag names what production ran.

**B. Footer.** Should everyday screens also get a visible footer line? B1: no
(this spec). B2: desktop only, under the page content. B3: phone and desktop.

## PR plan

| PR | Scope | First failing test |
|---|---|---|
| **1. Visible version and release:check** (`chore/rlt-188-visible-version`, this spec). | The label in `AuthShell` and `AccountMenu`, `release:check`, `docs/releases/README.md`, `AGENTS.md` § Deploys, the `native-apps.md` checklist. | `tests/ui/version.spec.ts` "docs/specs/visible-version.md › sign-in shows the build version before sign-in at 390px/1280px" and "the account menu ends with the build version"; `tests/release/check.test.ts` "docs/specs/visible-version.md › release:check refuses a version that is already tagged". |
| **2. v0.2.0 catch-up release** (after Open question A). | The release PR for A1. No product code. | `release:check` passes on its head; `release:tag` stays untested until Daisy deploys. |

No schema change and no migration. Nothing here deploys.
