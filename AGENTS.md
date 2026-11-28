# realti

Specs live in `docs/specs/`. Product code follows an approved spec. This checkout stays on `main`. Feature work runs in a linked worktree.

## Spec before code

For a new feature or a behavior change:

1. Write `docs/specs/<slug>.md`. Include the problem, the observable behavior, the decisions, and a PR plan. Run `/design` while the shape is still open. Run `/plan` when the codebase already constrains the approach.
2. Wait for approval before editing product code.
3. Implement from that spec. Run `/execute-plan <spec>` when it has a PR plan. Run `/implement` for one change that already has a spec.

A spec is done when an engineer can implement it without inventing behavior.

## Roadmap

`docs/specs/product-vision.md` is the source of truth for direction, principles, and the roadmap. Linear team Realti (`RLT`) mirrors it, one project per roadmap item. Check new work against its Principles. Each project's first issue is its spec.

## Worktrees

Worktree directory: `.worktrees/` (project-local, hidden).

Branch names use `feature/<slug>`, `fix/<slug>`, or `chore/<slug>`.

```bash
git worktree add .worktrees/<branch> -b <branch>
```

`/new` offers a Grok session worktree. `/execute-plan` creates its own worktrees and removes them after the stack is assembled. Remove a project worktree with `git worktree remove .worktrees/<branch>` once its branch is merged.

## Verification

A behavior change starts with a failing test that names the spec. The change is done when that test passes and `/review` reports no open issues.

## Git

Commit messages use conventional commits. Feature commits land on the feature branch, in its worktree.

## Database

Production and the beta share one Neon database, and it has no drizzle migrations table. Never run `npm run db:migrate` against it: drizzle would replay every migration from `0000`. Write the migration with `npm run db:generate` as usual, then apply only the new statements with a reviewed one-off script, and only with the owner's OK.

## Deploys

Vercel is not linked to GitHub, so merging to `main` still deploys nothing automatically. Daisy, the ops agent, deploys production after each merged, Checker-passed PR, bumping the version, updating `CHANGELOG.md` and tagging `vX.Y.Z` ([docs/releases/README.md](docs/releases/README.md)). Coding sessions never deploy themselves.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
