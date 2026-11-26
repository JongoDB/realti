# RLT-38 rule drafting and independent review implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans task by task; read the approved spec and brief first.

**Goal:** Draft one public rule, independently check it, and permit only explicit owner confirmation of current, loaded, checked content.

**Architecture:** Keep unpublished candidates in review items; immutable imported versions remain unchanged. Append checks and lifecycle events, transactionally project status with revisions, and share reservations through existing jobs/usage. Providers implement one injected RuleAI interface; transport evidence extraction stays separate from normalized privacy gates.

**Tech stack:** Node 24, Next 16, TypeScript/Zod, Drizzle/Postgres/PGlite, official pinned Anthropic SDK, Vitest and Playwright.

**Spec:** docs/specs/state-rules.md, RLT-38 row; coord/brief-rlt-38.md; normalized evidence decision dated 2026-11-25.

## Global constraints

- No live provider calls, real keys, new accounts, purchases, deployments, shared DB access or other worktree env files.
- Sonnet 5.5 low effort drafts; Opus 5.5 medium effort checks; output 8192 including thinking, input bounds 8000/4000, three separately reserved attempts per stage.
- No thinking parameter, sampling, tools, prefill, prompt caching, fallback models or hidden retries. Count locally before reservation.
- Live work requires owner action, live flag, selected key, verified privacy path and positive appropriate allowance; defaults off/zero.
- Uncertain billing retains reservation. Initial PA/MD/NC allowance never resets on import/deploy; subsequent/correction work uses monthly allowance.
- Raw Messages extractor recognizes only documented fields; missing evidence fails closed. No inferred provider/ZDR from requests or model IDs.
- Use new additive migration 0023 only, with default-preview idempotent apply script, erasure-safe user references and release registration.
- Every test/build/gate unsets inherited NODE_USE_SYSTEM_CA and NODE_ENV; production lane explicitly sets production. Ports 3341/54361, owned PG17 55031. Full gates under the machine lock, no worker/timeout overrides.

## Review focus

- A late AI result or import replay cannot overwrite a newer content/status revision or clear a warning.
- A complete normalized fake must not conceal missing raw Messages provider/ZDR evidence in production.
- Uncertain attempts, retries and month boundaries must never silently release or transfer budget.
- Account erasure must null attribution without deleting immutable audit history or blocking deletion.
- Public-source prompts/checks must exclude drafting rationale, prior answers and all household/listing/document objects.

## Tasks

1. **Review lifecycle (lead).** Start with the mismatched-rule confirmation test, observe red, implement owner/revision/current-evidence/check gates and append-only events/projection. Cover retirement, stale checks, replay, corrections and erasure. Commit once focused proof passes.
2. **Additive storage (schema worker).** Test missing schema, generate five review/status/check tables and projection in 0023, seed only AI-drafted imported history, add guarded apply script and release registration. Prove fresh/pre-change PGlite and local PG17, second run, drift and held lock. No shared DB.
3. **AI contracts and providers (provider worker).** Test strict one-rule wire format/static schemas and AST reconstruction; add lazy SDK adapters, explicit settings/timeouts/no retries, pure input bounds and normalized evidence gates. Audit the exact dependency tree. Fake every request and failure.
4. **Evidence/jobs/budgets (lead).** Select bounded permitted DB snapshot paragraphs; validate dates/quotes/declarations before checks. Reserve/settle each stage atomically, constrain initial/monthly scope, handle uncertain leases and privacy failures durably. No page/import calls.
5. **Owner UI (UI worker).** Extend existing owner-only admin page/actions, queue/filter/detail/status history, draft/check/edit/export/confirm/retire/resolve/retry; preserve server authorization/origin checks. Add keyboard/error/stale/axe proof and no nonadmin leakage. Import remains a script.
6. **Integration and release (lead).** Review both standards and spec, fix defects test-first, run full unit/concurrency/typecheck/lint/build/artifacts/dev/prod/observability gate once on expected final head, open main PR, document schema and owner verification-call follow-up, and report via Chirp. Leave #68 unchanged.
