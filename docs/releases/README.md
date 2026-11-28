# Releasing and deploying Realti

Every production deploy is a release with its own version
([visible-version.md](../specs/visible-version.md)). Merging to `main` deploys
nothing: Vercel is not linked to GitHub.

**Who deploys.** Daisy, the ops agent, deploys production after each merged PR
that passed Checker and Daisy's review (Jon's decision, 2026-11-27). Coding
sessions never deploy, never tag a release, and never run `release:check` or
`release:tag`. A release with an owner step, such as a migration, waits for the
owner's OK (`AGENTS.md` § Database). Never run `npm run db:migrate`.

## What a deploy needs

- The **Vercel CLI** (`npx vercel@latest` works; it is not a project dependency),
  signed in to the `jongodb` team with deploy rights on the **realti** project.
  On a machine with no interactive login, it reads the **`VERCEL_TOKEN`**
  environment variable. Never print it, pass it on the command line, or commit it.
- Push access to `origin` (for the release PR and the tag).
- Node 24.x (`package.json` `engines`).

No `.env` file and no `vercel env pull`: Vercel builds with the project's own
Production and Preview variables.

## How the version gets in

The deploy uploads source and **Vercel builds it** (not `--prebuilt`; a local
build would need production variables on disk). During `next build`,
`scripts/build-version.ts` sets:

- `REALTI_VERSION` from `package.json` at the archived commit;
- `REALTI_COMMIT` from the `REALTI_COMMIT` build variable if set, else from
  `build-commit.txt`. That file holds `$Format:%H$` and is `export-subst` in
  `.gitattributes`, so `git archive` writes the full commit SHA into it. Do not
  set `REALTI_COMMIT` in the Vercel project.

`/api/version`, the sign-in page, the account menu and Account then show
`Realti X.Y.Z · <7-char sha>`.

## Steps

1. **Prepare.** From an up-to-date `main` checkout, cut the release branch and
   generate the notes:

   ```sh
   git fetch --no-tags origin main
   git switch -c chore/release-vX.Y.Z origin/main
   npm run release:prepare -- patch   # or minor, or X.Y.Z
   ```

   Replace the `release` title and the "What you'll notice" placeholder in
   `CHANGELOG.md`, commit, push, and open the PR. Merge it after review. The
   release commit is `main` at that merge.

2. **Check.** `npm run release:check -- <release sha>`. It must print
   `Deploy <sha> as vX.Y.Z.` It refuses a version that is already tagged, a
   commit not on `origin/main`, and unfinished notes. If it refuses, stop.

3. **Archive.** Deploy only the committed release, never a working checkout:

   ```sh
   release_sha='<full release sha>'
   dir="$(mktemp -d /private/tmp/realti-release.XXXXXX)"
   git archive "$release_sha" | tar -x -C "$dir"
   cd "$dir"
   cat build-commit.txt               # must print $release_sha
   npx vercel@latest link --yes --project realti --scope jongodb
   ```

4. **Beta.** One Vercel project: beta is Preview, production is Production.

   ```sh
   npx vercel@latest deploy --target=preview --yes --scope jongodb
   beta_url='<deployment URL printed above>'
   npx vercel@latest alias set "$beta_url" realti-beta.jondevs.com --scope jongodb
   npx vercel@latest alias set "$beta_url" realti-beta.vercel.app --scope jongodb
   curl -fsS https://realti-beta.jondevs.com/api/version
   ```

   `appVersion` must be `X.Y.Z` and `appCommit` the first 7 characters of
   `$release_sha`.

5. **Production.** Record the current production deployment first, for rollback:

   ```sh
   npx vercel@latest inspect realti.jondevs.com --scope jongodb
   npx vercel@latest deploy --prod --yes --scope jongodb
   curl -fsS https://realti.jondevs.com/api/version
   ```

   If automatic domain assignment was turned off by an earlier rollback, run
   `npx vercel@latest promote <production url> --scope jongodb` and check again.

6. **Tag.** From the repository: `npm run release:tag -- "$release_sha"`. It
   refuses until production's `/api/version` matches, then creates and pushes
   the annotated `vX.Y.Z` tag.

**Rollback.** Redeploy the previous tag's archive with steps 3–5, or
`vercel rollback` to the recorded deployment. Never reapply SQL. Do not tag a
rollback.

A release with owner steps also gets `docs/releases/vX.Y.Z.md`, as
[v0.2.0](v0.2.0.md) has.
