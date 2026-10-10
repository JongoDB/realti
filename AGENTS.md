# realti

Specs live in `docs/specs/`. Product code follows an approved spec. This checkout stays on `main`. Feature work runs in a linked worktree.

## Spec before code

For a new feature or a behavior change:

1. Write `docs/specs/<slug>.md`. Include the problem, the observable behavior, the decisions, and a PR plan. Run `/design` while the shape is still open. Run `/plan` when the codebase already constrains the approach.
2. Wait for approval before editing product code.
3. Implement from that spec. Run `/execute-plan <spec>` when it has a PR plan. Run `/implement` for one change that already has a spec.

A spec is done when an engineer can implement it without inventing behavior.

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
