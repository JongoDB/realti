# Notifications

| | |
| --- | --- |
| **Status** | Proposed; implementation follows approval of this spec. |
| **Spec path** | `docs/specs/notifications.md` |
| **Tracking** | [RLT-10](https://linear.app/jongodb/issue/RLT-10), P1 NOTIFY; outcomes RLT-55 and RLT-56 |
| **Depends on** | [Product vision](product-vision.md), especially Principles 1, 7–12 and Notifications; [CORE](deal-model.md); [PLAN](plan.md); [RULES](state-rules.md); [PROP](property-facts.md); [CI](ci-hardening.md) |
| **Lifts** | Vision's comment-email and activity-feed non-goals: comments enter the weekly digest; a minimal authenticated What's new view supplies its detail. No immediate comment email. |

## Problem and decisions

A confirmed Plan date currently has no delivery path, and returning members cannot see what changed. NOTIFY delivers optional reminders and one weekly summary per search and recipient without leaking household content or depending on professional adoption.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Remind at 3 calendar days, 1 day and on the confirmed date. | Useful advance notice with a bounded volume, independent of the deadline's business-day calculation. |
| A valid assignee receives the reminder; unassigned professional work goes to the buyer to coordinate. | A role is not an account or an access grant; no arbitrary professional selection. |
| Both kinds require each recipient's opt-in per search; copies default off. | Existing membership is not a new subscription, and the mail provider requires consent. |
| Email contains dates and category counts, with details behind sign-in. | Titles, names, comments and property facts can disclose private circumstances. |
| One daily Vercel Cron Job, with a database outbox and one sending environment. | Fits current Hobby constraints, existing infrastructure and $0 spending; GitHub Actions schedules are unavailable. |
| Digest uses a small change journal plus PLAN events and daily warning observations. | Current mutable rows cannot reconstruct votes, deleted work or changes to dates. |
| Reuse the existing verified sender; no domain purchase or provider change. | RLT-87 owns realti's domain; missing configuration must not trigger spending. |

CORE owns roles, enrollment, assignment, visibility and Deal lifecycle; PLAN owns actionable context, confirmation and events; RULES owns arithmetic, zones and warnings. Consume these contracts. No Plan generation/mutation on reads, assignment, property lookup, recrawl, AI or legal interpretation here. RLT-34 and RLT-54 are concurrent work: use their spec rows. At base `0a0f468`, `lib/plans/` and `lib/deals/` are absent.

Existing code: `lib/email/` supplies `Mailer.send -> void`, Resend, MemoryMailer and magic links. Resend reads AUTH_RESEND_KEY/EMAIL_FROM and derives HTML from text; it exposes no receipt or idempotency option. `email_dispatches` counts successful magic-link sends (5/hour/address), not offers or scheduled jobs. Offer transitions email current role recipients synchronously and report failure without reversing the command; preserve those semantics. `lib/log.ts` accepts email/arbitrary strings and its URL redaction is insufficient. No scheduler exists.

## Reminder eligibility and recipients (RLT-55)

Eligible: persisted `todo|in_progress` Step, confirmed nonnull `due_on`, current actionable context and PLAN confirmation/household-set-date evidence. Manual dates need setter/as-of. No proposal, target-move date, preview, unresolved calculation or legacy date lacking evidence becomes a reminder deadline.

Exclude done, deleted, dismissed, superseded, archived, inactive-context and all read-only work, including terminated Deals. Closed-Deal work remains eligible only where PLAN/CORE keep it actionable, including post-closing Steps; closing replays nothing. Origin-free manual work uses PLAN context semantics. RULES warnings qualify confirmed dates without silently changing or canceling them.

Use current account, membership/Participant and CORE Step guards, including legacy invite-epoch fences. Check access, eligibility, opt-in, suppression and ownership at queue creation and immediately before **each attempt**. One envelope/user/opportunity, deduplicated by user ID, never CC/BCC.

| Ownership now | Primary recipient |
| --- | --- |
| Valid `assigned_user_id` | That person only, with active same-scope role and CORE Step access. No automatic household copy. |
| Unassigned `owner_role=buyer` | Active buyer. |
| Unassigned `owner_role=partner` | Each active partner with Step access; if none, buyer as coordinator. |
| Unassigned professional role, including an agent already on realti | Buyer as coordinator, labeled **This step needs an owner**. Role ownership alone never chooses a person, including when two agents or several participants exist. |
| Assigned user is removed, ineffective or cannot see this Step | Never send to that user; resolve as unassigned above from authoritative state. CORE still owns assignment cleanup. |

Never email non-account owners, pending invites, contact/document-derived addresses or sellers. Pre-contract lender/light roles wait for ROOM's explicit scope; no manufactured Deal/membership. Financing visibility alone does not subscribe a lender. Light roles require personal assignment; family never sees Step rows/counts.

Buyer/partners may enable **Copy me on other Plan reminders** (default off), requiring reminders opt-in and current Step access. Copies do not change ownership. No professional replaces an opted-out assignee. Buyer fallback also requires the buyer's opt-in. Shared UI describes assignment only; personal UI describes delivery eligibility. Nobody subscribes another user.

### Dates, changes and missed runs

For confirmed local date `D`, opportunities are local dates `D−3`, `D−1`, `D`; subtract calendar dates, not 24-hour milliseconds across DST. Send only the opportunity matching the property's **today**. No overdue nag, edit-triggered immediate mail or catch-up. Confirmation after the daily batch may miss that day's opportunity; disclose this before opt-in and wait for the next future opportunity.

Use RULES' IANA property-zone and confirmed cutoff/instant contract. Pre-contract/manual dates use saved-home context; Deal dates use confirmed Deal property context. A convention's zone must remain valid for that context. Missing/stale/unconfirmed split-county zone suppresses email: **Reminder time zone: Not on file · Ask your agent or title company to confirm the property's time zone**. No browser/server/state-based guesses or UTC fallback: PLAN's labeled UTC display does not authorize delivery. Consume PLAN/RULES intake, no new picker; missing home/zone never blocks in-app work.

Expire each opportunity at the next property-local date; a confirmed timed deadline also stops sends at its instant. Invalid/ambiguous cutoff uses RULES' missing state. Day-of copy is **Due today in your Plan**, never an expired-right claim. No hour/delivery guarantee: if the batch runs after an early cutoff, skip.

Accepted date/zone/cutoff changes, clearing a date, assignment, completion, archive, context and termination invalidate unsent work. Scan authoritative state even if hooks fail; never rewrite dates. Reopening/resuming allows only current/future unsent opportunities. Date A→B→A cannot resend `(Step, recipient, due_on, zone, lead)`; reassignment may give a new owner a still-current opportunity. Event revisions and warning changes do not create new opportunity identities.

## Weekly digest and What's new (RLT-56)

One envelope per opted-in `(search,user,week)`, including multiple Deals. Windows are **Monday 12:00 UTC to Monday 12:00 UTC**, half-open `[start,end)`, labeled with both UTC timestamps, independently of property deadline zones. Daily runs evaluate the latest complete window; defer unstarted digests only until the next Monday 12:00, then expire. No backlog flood. Start at the later of opt-in, current access interval and capture start; label partial first windows. Empty visible weeks record evaluation but send nothing. Own changes count; feed reads do not consume mail.

Filter **before aggregating**, using current CORE permissions, PLAN's actionable-context filter and continuous scope access since the event. Inactive, archived, dismissed, superseded and terminated/read-only work is excluded from digest and feed as well as reminders; readable history alone is insufficient. Recheck referenced resources at send; deleted comments/hidden Steps add no row or count. New/rejoined access grants no earlier digest history. Family sees homes/votes/comments; agents add permitted Plan and enrolled-Deal work. Deal-only recipients see only accessible Step changes, never search name, other homes, votes/comments, people or hidden counts. A search ID in a preference grants no `/s/*` access.

| Category | Included changes; grouping and exclusions |
| --- | --- |
| Homes | Added or materially edited saved home, including listing status. One affected home/category/window, no old/new values in journal or email. A repeated no-op, viewing, photo read, jurisdiction repair or PROP refresh is not a change. Deleted homes contribute no row/count; no retained address/removal event. |
| Votes | One changed `(home,user)` per window regardless of repeated toggles; no voter name, choice or vote note in email. Same-value no-op is excluded. |
| Comments | New comments still present and visible at send; one count per comment. No comment body or author in email, no email per comment, no deleted-comment preview or deletion notice. |
| Plan Steps | Generated/added, materially edited, assignment changed, started/reset, completed/reopened. Coalesce by Step/category; retain distinct completion/date changes. Completed Steps in a current context can contribute completion history. Once archived/inactive/removed/superseded/terminated, all its events are excluded; no archive/removal notification exception. No facts, proposals, completion notes or Document titles. PLAN retains deleted-Step history outside NOTIFY. |
| Confirmed dates | First confirmation, accepted change or clearing of a confirmed date, from PLAN events. No proposed dates or intake target, inferred deadline, nightly countdown change or repeated refresh. |
| Rule warnings | Newly observed additions/removals of RULES' Needs re-check, Rule updated, Retired and Source check overdue for a currently actionable, visible pinned Step. One Step/warning kind/window; no new legal claim or rewrite of date/reminders. Baseline warnings are visible on the Step, not mailed as new changes. |

Exclude notes, offers/options/amounts, documents, raw property/household facts, people/invite events, new-member announcements, scores, crawler bodies and failures. PROP retains sourced/as-of facts; no refresh or raw values enter mail. Warning changes describe evidence, not household rights/risk/eligibility.

### Capture, visibility and continuity

RLT-56 writes `search_changes` **inside** successful home/vote/comment domain transactions: type, server time, resource IDs, nullable actor ID and unique mutation/origin key; no content/amounts/choice or arbitrary JSON. Logs and `updated_at` are not history. Use home locks; atomically compare votes (including absent-pair concurrency); note-only edits/no-ops emit nothing. Comment ID dedupes creation. Imports/retries cannot duplicate adds. Home/comment deletion cascades their journal entries; no removed-resource event. Journal failure rolls back new-code mutations.

Read PLAN's `plan_events` and guarded projections directly: RLT-44 storage, RLT-46 CORE hooks, 45a/45b context/date events. Prefer Step child events over overlapping generation parents. Facts/context events are excluded; context still invalidates queued work. If CORE manual-Step creation has no PLAN event, RLT-56 adds only an ID-keyed creation entry to `search_changes` in that transaction, not a second audit stream.

Daily worker snapshots `(Step, warning kind, evidence revision)` under the Plan lock, through RULES' exact-pinned-version warning adapter, including calendar invalidation. First observation is baseline only; subsequent set differences atomically append deduplicated safe journal entries and update the snapshot. Label **Observed <timestamp>**, not law-change time. Sampling can miss between-batch transitions; RULES' live warnings remain immediate. Observation runs even when delivery is off; no checker/crawl/status writes.

Keep typed per-scope access baselines: membership/invite epoch, each Participant ID and grant time, plus personal assignment start where CORE requires O. Filter from the latest of these and opt-in/capture start; reassignment cannot reveal earlier Step events. Use PLAN assignment events for assignment start; missing history begins at observation time. Fresh enrollment/reinstatement starts a new interval; CORE's invite epoch detects legacy remove/rejoin between scans. Reconcile on evaluations/reads; no eligibility survives revoked scope.

Before capture enablement, owner deploys journal writers to beta/production and drains old writers, then runs a reviewed dry-run/apply baseline script. Show **Earlier changes: Not on file**. A rollback to unjournaled code disables digest completeness/delivery; after upgrading all writers, restart baseline and show **Some earlier changes are not on file**. No legacy triggers or invented overlap history.

### Minimal in-app view

Link **What's new** from search settings/account menu to authenticated `/notifications?searchId=<id>`: preferences, four complete weekly windows and current partial window, categories/counts/times and permitted resource links. Deal-only selector is **Deal updates**, no search name. Without a ROOM route, show only CORE-guarded Step title/date/warning/source/as-of here, read-only; no search DTO, enrollment or new task controls.

Behind sign-in retain PLAN/RULES' exact AI notice, pins, sources/as-of and missing-data follow-up; independently guard Document title/quote. Apply filters to counts and serialized IDs too. Empty: **No changes in this period**; legacy: **Earlier changes: Not on file**; error: **We couldn't load updates. Try again**. No read/unread, badges, realtime, cross-search inbox, mentions, immediate comment mail, push/SMS or general audit product.

## Consent, preferences and unsubscribe

Each user controls only their **Email reminders for dated steps** and **Weekly email digest** per search, both default **off** for existing/new users and professional enrollment. Save affirmative enable time/copy version; membership, assignment, email opening or delivery resumption is not consent. Rejoining retains opt-outs and needs fresh opt-in. Copies need reminders on and are cleared when reminders turn off. No prechecked/bundled consent or tracking. Reminder opt-in copy: **Get reminders 3 days before, 1 day before and on the due date. Emails run once a day and may arrive late or not arrive. Check your Plan for current dates.** Digest: **Get a weekly count of changes you can see. Details stay in realti.**

Existing sign-in/invite/offer-command mail remains outside these switches; NOTIFY does not reclassify or redesign it. Requested sign-in codes and agreed-transaction receipts are transactional service examples. Requested Step reminders are intended as transactional/relationship service messages, but remain optional. The digest is **nontransactional subscription** mail: apply full commercial safeguards conservatively. An API plan label does not determine legal status; no marketing ships here.

[Resend's acceptable-use policy](https://resend.com/legal/acceptable-use), checked 2026-11-12, requires explicit recipient opt-in, forbids unsolicited mail and quota-circumvention accounts, and requires company/address, reason and frictionless opt-out for bulk sends, honored within 7 days. Realti applies these safeguards to both NOTIFY kinds and processes opt-out immediately.

The [FTC CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business), checked 2026-11-12, makes primary purpose decisive and construes transactional categories narrowly. Commercial mail needs accurate headers/subjects, clear ad identification, a valid physical postal address, an easy free opt-out including all marketing, and oversight of the sender. Opt-out must work for at least 30 days and be honored within 10 business days, without login, fees or extra personal information. Transactional-only mail still cannot use misleading routing. US CAN-SPAM does not generally demand prior marketing consent; our opt-in policy is stricter. Legal classification or expansion beyond this US scope belongs to LEGAL, not a claim that every account email is exempt.

Digest footer: **Realti subscription update · Advertisement · You requested this weekly workspace update. <owner-approved postal address>. Stop weekly digests for this search · Stop all optional Realti email.** The word Advertisement is conservative identification, with no promotional material. Both kinds stay disabled without a valid owner-approved sender postal address; never infer it from a household property or publish a home address by default. Reminders footer: **Realti · <owner-approved postal address> · You requested Plan reminders. Stop reminders for this search · Stop all optional Realti email. Sign-in, invitation and offer-request emails are separate.**

Both kinds carry, from the first send:

```text
List-Unsubscribe: <https://<canonical-origin>/api/email/unsubscribe/<token>>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
```

[RFC 8058 §§3–4](https://www.rfc-editor.org/rfc/rfc8058.html): HTTPS POST accepts `List-Unsubscribe=One-Click` in either supported form encoding, no cookies/login/extra interaction; return 200 without redirect. DKIM signs both headers; owner verifies received raw headers before live enablement. GET/HEAD never change state (scanners fetch links). GET shows one accessible **Stop these emails** form; provide a second no-login **Stop all optional Realti email** form covering both kinds/all searches/future optional subscriptions. No confirmation email; repeated POST is harmless, invalid token responses identify nobody.

Tokens authorize **disable only**, bound to user/search/kind or user/global. Use the relevant preference/global-row UUID and issued-at plus domain-separated HMAC with existing AUTH_SECRET; constant-time verification, no email in URL, valid for exactly 90 days. Freeze issued-at on first attempt. Retain verification keys and old canonical POST origin at least 90 days after last send through rotation/RLT-87. Human GET may redirect; POST processes directly. Global stop-all overrides individual switches. Signed-in **Resume optional email** clears it but restores no subscription. Token never grants resource access/re-enable. Preference writes/final send authorization serialize on the user preference lock; opt-out stops unauthorized sends, but cannot recall a request already handed off.

## Scheduling and the shared database

Verified 2026-11-12 from Vercel's [Cron usage/pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing): Hobby permits **100 jobs/project, each at most once daily, per-hour precision** (a 12:00 expression may execute at 12:00–12:59 UTC). Cron is included, but Function usage still counts. [Fluid duration limits](https://vercel.com/docs/functions/configuring-functions/duration#duration-limits) give this Hobby configuration **300 seconds default and maximum**. Fluid compute does not lift Cron frequency limits. These are published plan limits, not inspection of private project settings; Hobby/fluid is the supplied project context.

One `vercel.json` entry `0 12 * * *` → `GET /api/cron/notifications`, shared by reminders/digests; Node runtime, `maxDuration=300`, **240-second worker budget**, 10-second provider request bound. At most 60 first-attempt NOTIFY envelopes/run, subject to caps/time. Prioritize day-of, day-before, three-day, then digests; oldest eligible/stable ID ties. Page 100 candidates and persist scan cursors; reset opportunity evaluation for each new local day. No page/action drains email, hourly/multiple-job workaround, paid queue, recursive self-call, GitHub schedule or new account. Cron is documented as legacy pending Schedules migration: use the supported path and re-verify at implementation.

[Cron management](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs): current production deployment only, overlapping/repeated runs possible, no failed-run retry. Require constant-time bearer CRON_SECRET verification before work; User-Agent/schedule headers grant nothing. Missing/invalid secret rejects; responses contain only counts/status. No caching/redirects; HEAD cannot dispatch. Owner retry invokes the same worker/identities/bounds. Otherwise wait for the next day and skip expired opportunities, never shift them.

### Exactly one sender

Singleton `notification_runtime`: nullable sender HTTPS origin/project ID (initially null), generation, run times/lease/cursor and capture baseline. Owner selects **production** via reviewed dry-run/apply script; local NOTIFY_SEND_ENABLED defaults false. Sending requires DB identity match, enabled flag, VERCEL_ENV=production, matching platform project ID and validated BETTER_AUTH_URL equal to stored origin. Beta projects named production still fail identity matching; previews/local never send. No first-process election.

Recheck gate before each attempt. CAS run lease: random token, 270 seconds, DB time; renew only inside budget. Claims/finalization compare lease and runtime generation. No DB locks across HTTP. Message leases/idempotency cover an expired worker already in HTTP. To switch environments: owner disables, waits for the 300-second bound and all leases/attempts to drain, edits sender/increments generation, configures/enables new sender last. Dedupe keys exclude environment/deployment; all share queue/quotas.

After `npm ci`, read installed **Next 16.4.6** Route Handlers, caching, route, maxDuration, after and fetch guides under `node_modules/next/dist/docs/01-app/`. Handlers stay request-time, private/no-store, no shared auth cache; await bounded worker before responding. `after()` is not a scheduler. Feed/settings/prefetch use PLAN's read-only CORE mode; preference actions reauthorize/revalidate. Only token unsubscribe and signed webhooks bypass sessions for their narrow capability.

## Delivery, budgets and failure

Extend `lib/email/` additively: optional HTML/headers/idempotency key and provider receipt, with compatibility adapter for existing callers. Reuse AUTH_RESEND_KEY/EMAIL_FROM and `/emails`, no Contacts/Broadcasts. MemoryMailer retains new fields and simulates typed failure/unknown outcomes. Expose only fixed error class, Retry-After/quota metadata and provider ID, never raw provider errors.

Use **Realti <existing verified sender address>**, plus the owner's existing monitored Reply-To. [Resend domain docs](https://resend.com/docs/dashboard/domains/introduction) require an owned verified domain for general recipients; [resend.dev restrictions](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) allow only the account's own address for testing. Do not invent an address or assume today's EMAIL_FROM is verified. Reuse an already-owned verified domain at $0 if available; otherwise live NOTIFY stays off until RLT-87/owner setup. Local memory transport and the in-app experience work with no key. Leave CI's deployed core email-validation contract intact; optional NOTIFY gates are additional, not a boot-time demand for a paid key. Live enablement also requires RESEND_WEBHOOK_SECRET and a verified callback configuration; missing setup never silently claims delivery tracking.

### Free-tier envelope

[Resend pricing](https://resend.com/pricing), checked 2026-11-12: **Free $0, 3,000 emails/month, 100/day, three domains, one webhook endpoint, 30-day provider data retention**. Pro is **$20/month for 50,000**, extra **$0.90/1,000**; no upgrade, automatic overage or other paid feature is authorized. These API-plan categories are not legal transactional classifications. [Usage limits](https://resend.com/docs/api-reference/rate-limit) currently give a default **10 requests/second/team**, shared across keys, and quota response headers. Use one in-flight NOTIFY send and ≥1 second between attempts, with shared persisted next-attempt time; honor a stricter returned rate limit.

Planning model, not observed account traffic: 20 dated Steps/search/month, 3 opportunities each, one owner recipient, and 4 subscribed digest recipients, budgeting **5 digest weeks/month**. Authentication/invite/offer reserve estimate: 100/search/month. Opt-in copies add volume explicitly.

| Workload | NOTIFY/month | Other mail estimate | Total/month; busiest modeled day |
| --- | --- | --- | --- |
| Owner household | `20×3 + 4×5 = 80` | 100 | 180; 5 Steps × 1 recipient + 4 digests + 10 other = 19 |
| 10-search private beta | 800 | 1,000 | 1,800; 2 due opportunities/search + 4 digests/search + 2 other/search = 80 |

One copy on every modeled beta reminder adds 600/month (total 2,400). Clustered deadlines can still exceed 100/day; no arbitrary beta-size/copy promise. One recipient is one envelope. Owner confirms no unmetered shared-account sender before enablement, otherwise reconcile/isolate or stay off.

New NOTIFY ceilings: **60 envelopes/rolling 24 hours, 1,800/rolling 31 days** globally, **6 reminders/recipient/rolling 24 hours**, plus one digest/search/week. Leave at least 40/day and 1,200/month nominal headroom for existing flows. Also cap **all new-code Realti mail** at **100 attempts/rolling 24 hours and 3,000/rolling 31 days** across beta/production, reserving before HTTP and retaining unknown/failed reservations conservatively. Count each retry as an attempt; never silently refund an unknown request. Rolling windows avoid assuming the provider's reset boundary. Honor provider quota errors by stopping until reset/owner reconciliation; do not retry into a quota wall. These caps never raise themselves; larger paid capacity needs an owner decision and spec amendment.

One transport budget/suppression helper covers **all** existing senders, preserving their limits, recipients, content and command/failure semantics. For NOTIFY, pass its existing reservation ID so transport does not reserve twice. Keep email_dispatches' success-only magic-link log unchanged. Before enabling NOTIFY, owner deploys metering to all live writers, drains old deployments and reconciles shared provider usage, seeding conservative ongoing-window reservations or waiting for windows to clear. Old binaries/other apps bypass local caps; no magic-link/offer replay through this queue.

Caps defer unstarted jobs only until their opportunity/window expiry. Provider acceptance displays **Sent to email provider**, not Delivered/read. Verified delivery means recipient-server acceptance, not inbox placement; no open/click tracking.

### Durable state and idempotency

Add tables rather than changing existing `email_dispatches` writers/checks. UUID IDs, UTC operation times, date-only opportunity dates, text/check enums, indexed FKs follow CORE. Internal tables are not client-readable.

| New table | Minimal contract |
| --- | --- |
| `notification_runtime` | Singleton and sender gate/run state above; capture completeness/baseline version and cursor. No secrets or cached recipient list. |
| `notification_preferences` | Unique `(search_id,user_id)`, two booleans default false, household-copy boolean default false, enable timestamps/copy versions, revision and typed per-scope access-epoch/grant-time map. Search/user FK cascade. Actions cannot write another user's row. |
| `notification_users` | User PK/FK cascade; overriding stop-all flag, revision/disable timestamps. Shared serialization point for global unsubscribe and per-user send authorization. |
| `notification_deliveries` | Unique logical key; kind, search/user FKs cascade; nullable Step FK cascade; due date, property zone, lead or weekly bounds; selected resource IDs/input fingerprint, safe counts, template version; `pending,claimed,accepted,delivered,skipped,failed,unknown`; attempt count, first-attempt/retry/expiry times, random lease token/expiry, runtime generation, nullable provider ID and fixed reason. CHECK exactly the appropriate kind fields; unique reminder tuple `(step,user,due_on,zone,lead)`, digest `(search,user,window_end)`. Index due state/time and provider ID. No address/body/quote storage. |
| `mail_attempts` | Shared transport reservation ID, nullable delivery ID FK SET NULL, kind, nullable user ID FK SET NULL, domain-separated HMAC of normalized recipient address, reserved-at/next-attempt time, fixed outcome and nullable provider ID. Index time and recipient/time. No raw address/content. IDs bind webhook outcomes even for non-NOTIFY mail. |
| `mail_suppressions`, `mail_webhook_receipts` | Recipient HMAC PK with hard-bounce/complaint/provider-suppressed reason/time; webhook receipt unique provider event ID, provider message ID, recipient HMAC, processing time and allowlisted status (pending correlation if needed). No raw payload/email. Suppression is not a search membership. |
| RLT-56: `search_changes`, `notification_warning_observations` | Journal contract above, search FK cascade, resource links cascade on deletion; nullable actor FK SET NULL, unique origin event/mutation key; `(search_id,occurred_at,id)` index. Warning baseline keyed by Step with typed current set/revisions; Step FK cascade. No duplicate copy of PLAN events. |

Keys survive deployments/runtime switches. Accepted/unknown/expired outcomes never reset. A pre-attempt eligibility cancellation may resume the same current opportunity if eligibility returns; opt-out/expiry/prior attempts are terminal. Empty weeks are terminal skipped/empty. Retry via the same row/CAS. Claims changing generation cannot turn a provider outcome into pending.

Claim in a short transaction under runtime/user locks: recheck permissions/preferences/eligibility, freeze minimal payload/fingerprint, reserve one transport attempt, commit. Resolve email in memory and bind recipient HMAC. Freeze date/counts/template/links/sender for byte-identical retries (deterministic signed opt-out tokens, including frozen issued-at). Reauthorize each retry; changed scope/fingerprint/email/sender/preference cancels instead of changing payload under a key. Revocation after final authorization cannot recall handed-off mail; generic bodies and guarded links bound exposure.

Resend [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys) retain results **24 hours**. Send a stable delivery-UUID key. On transient transport/timeout/429/5xx, at most **3 attempts total**, same key/payload, with 1-second then 3-second jittered minimum backoff and valid Retry-After taking precedence. If backoff cannot fit the worker budget, persist retry time for an owner retry or the next daily invocation. **Never retry after 23 hours from first attempt**, nor after opportunity expiry. Persist provider receipt atomically with claim CAS. If the process dies after provider acceptance but before receipt, reclaim only within that 23-hour bound with the same key. After the bound, unresolved outcome becomes `unknown`; owner may reconcile by provider ID/dashboard, never blindly resend or issue a new key. This gives duplicate suppression with explicit uncertainty, not a false exactly-once-delivery claim. Known permanent recipient/schema errors fail the row; auth/domain errors pause the sender; invalid idempotency/payload conflicts pause and require a fix. No notification failure rolls back a Step or prevents household completion.

### Bounces, complaints and safe observability

One `POST /api/email/resend-webhook` for all kinds: sent/delivered/delivery_delayed/failed/bounced/complained/suppressed only. Verify **raw body** with SDK/RESEND_WEBHOOK_SECRET before projection, dedupe signed event IDs; 256 KiB cap. Invalid signature 400, unavailable DB 503, unknown signed type ignored/200. [Verification](https://resend.com/docs/webhooks/verify-webhooks-requests), [event types](https://resend.com/docs/webhooks/event-types). Endpoint remains on canonical sender origin; it never dispatches mail.

Match provider ID to reservations, handling out-of-order events; a terminal negative outcome cannot be cleared by a later delivered event. A verified negative event can arrive before the send receipt; retain its ID/status/recipient HMAC only and join when receipt is committed. Hard bounce, complaint or suppression blocks **all automated mail** to that address across searches, including future NOTIFY jobs; prefer user ID for UI, recipient HMAC for address-level enforcement. A temporary delay remains provider-owned retry, never send a second email. [Resend also suppresses hard bounces/complaints account-wide](https://resend.com/changelog/suppression-list-support); do not bypass it with another key/domain. Never auto-clear a complaint. Removal requires owner review of recipient's renewed request and provider state; no automatic test email. A user sees **Email delivery stopped. Check your email settings or contact support**, without provider bodies or someone else's address. A complaint is not proof another member opted out.

For unknown provider IDs, no household lookup by address: permit verified recipient-HMAC suppression and minimal receipt only. Discard bodies. Resend receives recipient/generic body and retains under its terms; tracking off is not zero retention or hidden transport metadata. No new AI/analytics service.

Extend `lib/log.ts`'s union **and payload constructor**, using CI's runtime allowlist/static messages: run/claim/accepted/skipped/failed/unknown/webhook outcome, opaque run/delivery IDs, fixed reason, numeric count/duration. No addresses/hashes, names, content, URLs/tokens, headers, provider bodies or SQL. URL redaction is insufficient; no arbitrary error-string passthrough. Capture stdout/monitoring with synthetic sensitive values in tests.

Daily indexed cleanup: reservations older than 31 days, webhook outcomes/receipts older than 90 days, journal older than four complete weeks plus current window. Retain current warning baselines and delivery uniqueness tombstones for Step/search lifetime, clearing expired payloads. Preferences/global opt-outs last until account/search deletion; HMAC suppressions until reviewed clearance. TRUST owns broader erasure; FKs cannot block deletion. No body/email archive.

### What the household sees

Feed and Plan remain usable with keys absent or all sending disabled. Show notification status next to personal settings, and household-only Step detail where relevant:

- **Email reminders are off. Check your Plan for dates.** when personal opt-in is off.
- **Email delivery is unavailable. Check your Plan for dates; updates remain in What's new.** when sender/key/webhook setup is absent or disabled.
- **Emails are delayed. Check your Plan for current dates.** when last successful daily completion is over 36 hours old, or quota/worker failure leaves eligible work unsent.
- Shared assignment status: **This step needs an owner · Buyer coordinates follow-up**, independent of anyone's opt-in. The buyer alone sees **You can enable reminders for this step** when their own subscription is off; never expose consent-dependent gaps/status to other members.
- **No reminder sent for this date. Check the Step's current date and status.** for an expired/unknown opportunity; never a false Sent badge.

Only the recipient sees personal outcomes/preferences. Household sees assignment/coordinator gaps and service-wide availability only, never another user's subscriptions or bounce/mailbox status. Professionals see only their permitted work/status. Missing postal footer or sender/transport configuration disables both kinds. No email-about-email-failure, infinite spinner, invitation or delivery gate on task completion.

HTML and text contain equivalent information and links, with no images/attachments/external fonts. Fixed subjects **Realti: Plan reminder** and **Realti: weekly updates**. Reminder body: **A step in your Plan is due <full local date with year>. <3 days away / Tomorrow in the property's time zone / Due today in your Plan>. Sign in to review the step, its source and current date.** Add **This step needs an owner** only for coordinator fallback and **Verify this Step's source and date with your professional** for an existing rule warning. Show a confirmed cutoff/zone/offset only if present; otherwise **Time of day: Not on file · Ask your agent or title company**. Digest lists only nonzero category counts and window, then **Sign in to see what changed**. No search name, property address, arbitrary title/reason, author/completer, raw fact, document text/title, contract quote, vote/comment text, price, budget, tax, fee, wire/contact instruction, legal-right assertion or neighborhood/people score in headers, preheader or either body. This also avoids turning inferred household circumstances into inbox content (Principle 10).

Use validated canonical-origin links to `/notifications` with opaque validated IDs; no magic sign-in token/download capability. Existing safe sign-in callback resumes with fresh authorization. Behind sign-in retain upstream source/as-of and Not on file follow-ups. Email date provenance: **Source: your saved Plan · As of <evaluation timestamp>**; it asserts no underlying rule/property fact.

HTML/text have equivalent dates, zones, links and opt-out choices; no images, attachments or external fonts. HTML: lang=en, semantic headings/lists, descriptive escaped links, 16px body, ≥4.5:1 contrast, 44px targets, no color-only urgency; layout tables use presentation role. Text has full URLs. Settings/feed: keyboard, 320px/200% zoom, labeled controls/focus, preserved input and announced saves/errors. Unsubscribe works without JS. Copy: `lib/copy/notifications.ts`.

## Verification and PR plan

Every first failing test uses `describe("docs/specs/notifications.md", ...)`. Local fake clock, MemoryMailer, fixture RULES evidence, PGlite and guarded Playwright prove behavior without Neon, real mail or paid services. Separate-connection races use CI's **local Postgres** lane; PGlite alone is not concurrency proof. Implementation completion requires relevant tests, `npm test`, `npm run typecheck`, `npm run lint`, applicable Playwright/axe and `/review` with no open issues. Current GitHub Actions billing prevents jobs: this docs PR does not repair billing or wait for CI.

Split RLT-55 into two reviewable rows because account-wide transport metering and additive schema must precede scheduling. RLT-56 remains one behavior PR on those foundations; create the extra tracker row only when implementing after spec approval, without duplicating outcomes.

| PR / issue and dependencies | Changes | Failing test first (suite names this spec) | Schema and owner action |
| --- | --- | --- | --- |
| **RLT-55a — delivery foundations**: CORE **RLT-34 (34a/34b)**, PLAN **RLT-44** event schema. Reuse CI privacy/env contracts; not blocked on Sentry. | Preferences/global stop-all and unsubscribe capability, runtime gate, deliveries/attempts/suppressions/webhook tables; additive mailer receipt/options, metering/suppression for every existing sender, signed webhooks, disable/status UI. No scheduled sends. | `tests/notifications/delivery.test.ts`: “two environments reserve once; a crash after acceptance never sends twice”; initially drive legacy magic-link/offer and new fake calls through caps. `tests/concurrency/notifications.test.ts`: duplicate claims, cap boundary, opt-out and stale-worker races across connections. Assert raw-body signature/replay and ≥30-day no-login disable. | Generate new tables only; reviewed idempotent one-off apply script plus separate sender-selection/usage-reconciliation dry-run script. Owner OK/apply only new SQL; manually deploy compatible mailer to all writers, drain old deployments, confirm existing verified sender/Reply-To and account usage, configure one webhook/secret, verify received DKIM unsubscribe headers. Owner approves the postal footer before live use; no new account/purchase. Sending stays off. |
| **RLT-55b — per-Step reminders**: 55a; CORE **RLT-34**; PLAN **RLT-44, RLT-45 (45a), RLT-110 (45b), RLT-46**; RULES **RLT-36/RLT-104** for conventions/imported evidence. PLAN UI 45c can compose status later; it is not an engine prerequisite. | Eligibility/owner resolution, read-only projection, invalidation from accepted events and authoritative scans, local-date opportunities, worker/leases/cursors, one Cron config entry and failure/status copy. | `tests/notifications/reminders.test.ts`: “only a confirmed actionable Step reminds its visible owner”; table covers every CORE role, missing/proposed/legacy dates, household copies, absent professional, DST/split zone/missing home, cutoff-before-batch, date A→B→A, done/reopen, inactive/resume, archive/terminate/close, old-writer removal and retry uncertainty. | No further DDL. Owner selects production sender row with script and approved postal footer, sets NOTIFY_SEND_ENABLED only there and CRON_SECRET, then manually deploys after foundation rollout. Users opt in themselves. Confirm first daily receipt/counts and default-off beta; agent never deploys/settings-mutates. |
| **RLT-56 — weekly digest and What's new**: 55a/55b; CORE **RLT-34**; PLAN **44, 45a, RLT-110/45b, 46**; RULES **36/104** baseline. Consume **RLT-37** source observations and later 38/39 statuses when shipped; no live ingestion/AI dependency. | Journal at home/vote/comment commit points, warning snapshot/diff, access epochs, weekly evaluation/coalescing and safe mail, minimal view and digest preferences/status. Read PLAN events without a second audit stream. | `tests/notifications/digest.test.ts`: “empty or hidden changes send nothing; each recipient gets only their continuous authorized week”; creation/deletion/no-op/multiple-toggles/date/warning fixtures, family vs household vs agent vs lender/light, rejoin between scans, missing capture, Monday boundary/cap spill/expired week, source/as-of and no sensitive values in HTML/text/serialized props. Playwright tests keyboard preferences, generic public unsubscribe and guarded detail/axe. | New search_changes and warning-observation tables only; generate/review/apply with owner OK before consumers. Owner manually deploys capture-enabled writers everywhere and runs reviewed baseline script after draining older writers; configures the approved postal footer before enabling either kind (already required by 55b). No backfilled history or new scheduler/account. |

RULES RLT-36's schema/calculator and RLT-104's imported evidence must be present; RLT-37 source metadata is consumed rather than fetched by NOTIFY. Missing later checking/recrawl rows produce their actual Not on file/current warning state, never fabricated confirmation. RLT-39's spec currently chooses GitHub scheduling: NOTIFY does not implement or depend on that schedule and does not amend it. RLT-47, paid PROP adapters, RLT-87 and ROOM are not code prerequisites; lack of a verified sender blocks live delivery, and lack of professional enrollment blocks that recipient only.

Schema PRs run `npm run db:generate` and `npm run db:check`; test generated SQL and the reviewed apply script on fresh/pre-change local PGlite plus old-shaped writes/deletes. Rebase migration metadata against concurrent CORE/PLAN work; choose the next number at implementation, no unrelated schema drift. Shared beta/production Neon has **no Drizzle migrations table**. Only new tables/nullable additions, only reviewed new statements applied by the owner with OK; never db:migrate, replay, startup migration or a real-DB test. Roll back application with additive data intact and sending off; re-baseline capture if an old writer returns. Merge deploys nothing; owner alone deploys production.

This task changes only this spec, not product code, tests, migrations, CI or Vercel settings. Claude reviews and merges the docs PR; no agent merges it.

## Open questions for the owner

- **Sender identity/privacy:** Recommend the existing owned, Resend-verified sender and monitored Reply-To at $0; confirm this identity may send generic Plan dates/counts (Resend retains mail 30 days). If unavailable, keep live delivery off until RLT-87; do not buy a domain here.
- **Capacity/money:** Recommend Free ($0; 100/day, 3,000/month), sufficient for the modeled 180/month owner or 1,800/month beta; any Pro upgrade ($20/month for 50,000, then $0.90/1,000) requires separate approval. Keep excess work bounded/deferred without upgrading.
- **Postal footer/legal:** Recommend an existing valid business/registered mailbox address for both kinds under provider bulk-mail safeguards; approve publication or keep delivery off. A new mailbox's cost needs a separate owner-approved quote; never infer or publish a home address.
