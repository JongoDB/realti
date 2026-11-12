# Data rights, security and privacy

| | |
| --- | --- |
| **Status** | Proposed; docs only. Product implementation follows approval. |
| **Spec path** | `docs/specs/data-rights.md` |
| **Tracking** | [RLT-15](https://linear.app/jongodb/issue/RLT-15), P3 TRUST; [RLT-69](https://linear.app/jongodb/issue/RLT-69), [RLT-70](https://linear.app/jongodb/issue/RLT-70), [RLT-71](https://linear.app/jongodb/issue/RLT-71). Full descriptions read 2026-11-12. |
| **Depends on** | [Vision](product-vision.md#data-rights-security-privacy), TRUST roadmap and Principles 1, 4, 8–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [DOCS](documents.md), [ROOM](deal-room.md), [DEAL](deal-timeline.md), [COST](cash-to-close.md), [PA](state-pa.md), [PROP](property-facts.md), [OFFER](offer-options.md), [CI](ci-hardening.md). |
| **Amends** | [Shared-search security/data handling](shared-search.md#security-and-privacy): replaces implicit plaintext-backup risk acceptance and operational-SQL account deletion with the explicit threat model and erasure contract below. Lifts sign-in's account-deletion exclusion. Adds audit admission to DOCS' existing reader. |

## Problem and decisions

The buyer owns the workspace but cannot export it, see who opened a document or erase it safely. Removing a professional ends access, not retention. Database cascades cannot remove Blob objects, and live deletion cannot immediately erase historical backups.

Decisions made in this spec:

| Decision | One-line reason |
| --- | --- |
| Provider-managed at-rest encryption; no application content key or paid KMS. | Meets encrypted storage while preserving DOCS direct uploads, verification and original signed bytes. |
| Explicitly disclose logical plaintext to authorized operators/backups. | Disk encryption does not protect against SQL/store credentials or a compromised running application. |
| Buyer and partners read the log; only buyer exports or deletes a search. | Household visibility and buyer administrative authority remain distinct. |
| Commit the log before releasing content; fail closed. | Best-effort asynchronous logging cannot account for every admitted open. |
| One streamed ZIP from a metadata snapshot and guarded originals. | Avoids a second PDF archive and the nonstreamed Function response limit. |
| Recent sign-in, explicit confirmation, seven-day undo. | Destruction needs a deliberate action without depending on email delivery. |
| Buyer-account deletion includes their search; no automatic transfer. | A partner must not silently become the data owner. |
| Other members' account deletion preserves shared purchase records with erased attribution. | Leaving cannot destroy another buyer's deal or professional contributions. |
| Wrap Better Auth's own deletion primitive after cleanup. | Auth owns user, account and session lifecycle. |
| Daily resumable cleanup, temporary restore-safety receipts, no indefinite identified audit or legal hold. | Erasure must survive inactivity, failures and database restores at $0. |
| No export/deletion event mail. | In-app confirmation/status needs no new mail category or quota. |

At **4d42d65**, CORE/RULES/PROP tables exist; `lib/authz.ts` is search-only and `lib/plans/`/`lib/deals/` are absent. Read pending RLT-34 branch `feature/rlt-34-deal-commands` at **a0f0871** (PR #15) for commands/guards, and RLT-37 `feature/rlt-37-source-ingestion` at **7ff8714** (PR #24) for public ingestion/reservations. Better Auth **1.7.7** in `lib/auth.ts` has 30-day sessions, 24-hour freshness, no cookie cache and deletion disabled. Search settings only rename. Photos already use private Blob.

## Ownership and handoffs

Keep CORE's matrix, role adapter, invitation epochs, locks and revocation, including ROOM's exclusive Plan lender or Deal scope. TRUST adds account/search deletion fences to all protected reads, direct actions, lists, background publication and notification eligibility. A session or old capability never overrides current scope.

| Upstream seam | TRUST answer |
| --- | --- |
| CORE stable Document identity, nullable actors and completion erasure marker | Audit each Document identity even when copies share bytes. Set `completed_actor_erased` before deleting the actor; preserve role/time. Preserve cleanup locators before cascades. |
| DOCS encryption and pre-byte reader hooks | Provider encryption needs no format/key columns. Add the admission transaction below to `openBytes`, page reads and quarantine verification; retain DOCS serving/cache rules. |
| DOCS removal, zero-reference disposal, abandoned uploads and quotas | Daily cleanup calls its reference-aware disposer after token/lease expiry. Search erasure retires all references; uncertain deletion retains reservations and locators. |
| ROOM profiles, Plan/Deal Participants, professional uploads, invitations/returns | Erase identity and credentials; remove access and pending admission. Published Documents belong to the household after uploader removal/account deletion. Removal alone erases no household content. |
| ROOM questions/answers and `authorizedByUserId` | Export household-visible content; scrub actor and authorizer IDs inside JSON as well as FKs. Preserve shared answers with erased attribution, role/time. |
| DEAL intakes, versions, links, private quotes and immutable confirmation history | Export retained evidence/results; search erasure removes it all. Account erasure removes recorder identity without changing confirmed dates. Individual Document removal still masks quotes rather than clearing dates. |
| PLAN/COST/OFFER intake, events, origins, results and shares | Export retained household contexts; erase them with the search and scrub recorder/assignment JSON with accounts. No regeneration, new estimate or source fetch. |
| RULES corrections/import/review/readiness attribution | Erase private correction content/submitter and identifying operational attribution. Keep public rules, evidence, checks, hashes and deidentified review dates/basis; no household text enters public packs. |
| NOTIFY preferences, lifetime uniqueness keys and suppressions | Scope deletion removes preferences, opportunities, envelopes, journals and digest keys; bounded shared delivery/suppression exceptions are specified below. |
| PROP/PA public datasets versus home facts | Erase home-bound facts and links. Keep independent public packs, catalogs and area datasets containing no household IDs; never reconstruct erased household associations. |

**P4 DATA owns closed-deal opt-in, withdrawal and aggregates of at least ten deals per county.** Closing, export and document AI consent imply none of that consent. No analytics contribution/consent field here; DATA must add its own export/erasure adapter before using household records.

## Encryption and threat model (RLT-69)

Independently checked **2026-11-12**; these are verification dates, not inspection of deployed settings.

| Primary source | Verified fact and consequence |
| --- | --- |
| [Vercel Blob security](https://vercel.com/docs/vercel-blob/security), [private storage](https://vercel.com/docs/vercel-blob/private-storage) | Stored files use AES-256, decrypted on retrieval. Private reads require the store token; the app supplies user authorization. Covers originals, quarantine and export snapshots at rest. |
| [Neon security overview](https://neon.com/docs/security/security-overview), [security](https://neon.com/security) | Customer data uses AES-256 at rest with provider-managed keys/rotation; connections require TLS. Includes database storage without individually encrypting columns. |

**DOCS' private Blob satisfies RLT-69's encrypted-at-rest criterion.** Copy: **Documents are encrypted at rest by our storage provider. Realti checks access each time you open a document.** No end-to-end/buyer-key claim.

Protect against another household, excessive professional scope, removal, leaked app links and content in diagnostics. Provider encryption protects storage media; it does not protect against stolen SQL/store credentials, an authorized operator or a compromised application/provider. The application log cannot observe direct provider-console reads. Restrict credentials to server/owner; emergency provider access is not advertised as completely audited. Recipients can save copies.

Shared-search's backup risk is revisited explicitly: notes remain logically plaintext to the app, SQL operators and restored logical backups, although storage media is encrypted. This narrower model is subject to the owner privacy question before publication. Apply CI's positive telemetry allowlist; no content in logs, fixtures, replay, ads or public rules. Existing approved AI privacy gates remain mandatory.

No application content key exists, so no application content-key rotation/recovery is needed. Providers own their key lifecycle. Store/database access credentials remain env secrets, never DB rows/client DTOs. Owner rotates them in both environments and drains old readers before revocation. Lost credentials pause access until recovered, not cryptographic erasure. Never rotate `AUTH_SECRET` for storage. Application encryption/paid KMS requires a separate design and price approval; no dormant integration ships.

## Document access log (RLT-69)

An **open** is admission to release bytes or content-derived page text, not proof of reading. Each underlying read invocation gets a server-generated access UUID. Retrying/reconnecting is another open; constructing a capability without opening it is not. Never client-deduplicate later opens.

| Path | Action/count |
| --- | --- |
| DOCS attachment GET, household or professional | `download`, one per full response, with actual actor/role. DOCS still serves attachments, not inline PDFs. |
| Guarded page/citation text | `view`, one per content-returning request. Metadata, HEAD, lists, log views, prefetch and denied requests are not opens. Never prefetch content. |
| DOCS/DEAL AI source read | `ai_read`, initiating household actor and server purpose. Local quote checking uses `view`, purpose `quote_check`. A source read does not prove provider transmission. |
| Export original | `export`, every admitted Document identity, including copies whose bytes occupy one ZIP entry. Each ZIP retry logs again. |
| Quarantine verification | `verification`, initiating uploader/role, upload and Document identity. Label a system check, not human reading or AI transmission. Cleanup/HEAD consumes no content. |

Add server-owned action/purpose context to DOCS options, default `view`. `readDocumentPages` passes one admission to `openBytes`; do not double-log the same byte read. Viewing stored AI output alone does not fabricate a source open. Browser input supplies no role, actor, time or system authority.

**Exact hook:** in `lib/documents/files.ts`, `openBytes()` obtains the immutable store stream without consuming/releasing content, then performs DOCS' final authority/object check. In that short Plan-first transaction, recheck account/search fence, scope, availability/hash and insert `document_access_events`. **Await commit before returning the stream, parsing it or returning text.** Failed insert/commit cancels the stream and returns `access_log_unavailable`/503: **We couldn't record this document access. Try again.** Quarantine verification uses the same helper after intent/assignment authorization and immediately before consuming its stream, without treating quarantine as Available. No network under locks, `after()`, stdout or queued/best-effort substitute.

Keep DOCS reservations and dispatch/publication checks. Even a Blob-cache hit passes this hook on every app request. Preserve `Cache-Control: private, no-store, max-age=0`, `CDN-Cache-Control: no-store` and `Vercel-CDN-Cache-Control: no-store`, with no 304 or shared application cache; internal immutable-store caching grants no access. Revocation cannot recall bytes already handed off. Admission may precede a cancelled/failed transfer: rows say **Access allowed**, with **This records access allowed by Realti, not proof of reading or a completed download.** A store-open failure consuming/releasing no content has no row. Do not claim a distributed transaction with Blob.

`document_access_events`: UUID; owning Plan FK cascade; nullable Deal/Document/Participant FKs SET NULL, retained Document UUID snapshot; nullable actor user FK SET NULL; canonical role at admission; checked action/purpose; DB timestamptz; unique access UUID; nullable upload/export reference and `actor_erased_at`. Index `(plan_id,occurred_at,id)` and Document/time. **No copied name, email, IP, user-agent, title, URL, locator, hash or text.** Resolve current names/titles through household guards; removed file → **Removed document**; erased account → **Deleted member · <role>**. Missing names use household/role labels, never email.

Buyer and partners see **Document access** in vault/detail, newest first, keyset pages of 50 and document/action filters. Others see no navigation, rows or counts; CORE denial conventions apply. Retain **90 days**, or until search erasure; account purge scrubs actor linkage but keeps role/time until expiry. Ordinary code inserts only; explicit retention/erasure may scrub/delete. Reads exclude expired rows immediately, daily cleanup removes them. Copy: **Last 90 days · Logging started <capture time>. Earlier access: Not on file.** No invented backfill; enable the claim only after every deployed reader uses admission.

## Household export (RLT-70)

Search settings → **Your data → Export household** is buyer-only, with authoritative session created less than **24 hours** ago; older sessions use existing sign-in confirmation. Partner copy: **The buyer can export this household.** Other roles get no private export data. Include the enduring Plan and **every retained Deal**, including closed, terminated and Earlier work.

Preview: **Includes household notes, money inputs, questions, answers and original documents. Keep it somewhere private.** List exclusions below before confirmation. No recipient picker, professional endpoint, public sharing or email attachment.

### Format and contents

One `realti-household-<export UUID>.zip`: UTF-8 JSON, `schemaVersion:1`, UTC operation times, unchanged local dates and exact original PDFs without recompression. README explains formats, omissions and no import/restore feature. Manifest records snapshot time, counts, availability, Document-to-file mappings and original hashes/sizes. UUID-based ZIP paths prevent title traversal; titles remain JSON strings. Use a maintained streaming ZIP library with backpressure.

| Section | Include/exclude |
| --- | --- |
| Search/homes | Brief, saved homes/facts/source URLs/provenance, existing criteria if present, votes and live comments; home-bound PROP through positive schemas, preserving source/as-of/checked dates and gaps. Never fetch/re-read sources. |
| Household notes | All buyer-visible household notes, including partners' notes. There are no separate private-per-member notes. Exclude other searches/account data and removed comment bodies. |
| Plan/timeline/history | Facts/intake with COST/OFFER contexts, Steps/origins, confirmed dates/conventions, completion/events, DEAL intakes/versions/private evidence/links, retained history and off-app-copy gaps. No recalculation. |
| Questions/readings/options | Household-visible ROOM questions/answers and DOCS contact/wire-check history; current checked DOCS/DEAL AI output/citations/coverage and household OFFER results/shares. Preserve source/legal guards; restricted/blocked results become explicit unavailable entries. No prompts, hidden reasoning, rejected output or provider dumps. Project every quote in Steps, intakes, history, answers and readings through current source guards; removed/blocked source excerpts become unavailable, never a raw table dump. |
| Documents | Metadata, attachments/grants by export-local person reference; exact available original PDFs at `documents/<object UUID>.pdf`. Source/Deal copies can map to one file. Metadata-only entry: **File: Not on file · Ask the document provider.** No quarantine, rejected, removed, blocked or corrupt bytes. |
| People/access log | Retained 90-day log; export-local person IDs, display name and role needed for attribution. Buyer's own email only. No others' email/company profile, auth IDs, invitations/tokens, devices or other-client data. Preserve erased attribution. |

Uploaded-photo id/order/date metadata is included; **home-photo binaries and hotlinked listing photos are excluded** in this first export, disclosed in preview/manifest. Listing links stay links. Licensed payloads need affirmative export rights; otherwise include source/date and **Not included · Source export permission not on file · Ask your agent for a permitted copy**. Disabled Regrid/ATTOM make no call. Exclude full state packs, owner-only snapshots, other users' corrections and provider logs. Include only relevant pinned rule/version, dates, permitted excerpts/links. Private signed PDFs never become public evidence.

### Snapshot, private delivery and limits

Primary sources checked **2026-11-12**: [Function limits](https://vercel.com/docs/functions/limitations) cap nonstreamed bodies at **4.5 MB** and exempt streamed responses; [Hobby fluid duration](https://vercel.com/docs/functions/configuring-functions/duration) permits **300 seconds**. Published limits do not establish private settings. Installed Next **16.4.6** route-handler, route params, caching, `after()` and `maxDuration` guides were read after `npm ci`.

Preparation takes a read-only repeatable-read metadata snapshot (≤30 seconds), pinning immutable Document IDs/objects. Bounds: **16 MiB metadata, 100 Document records, 128 MiB distinct originals, 160 MiB total ZIP** including overhead. Never truncate or omit an available original to fit. Capture time/sections are in `manifest.json`; use `search.json`, `homes.json`, `notes.json`, `plan.json`, `timeline.json`, `history.json`, `questions.json`, `documents.json`, `readings.json`, `options.json`, `people.json` and `access-log.json`. Snapshot audit history ends before the download's export admissions. Ordinary later edits do not rewrite the snapshot; Resource removal/blocking, account erasure, search deletion or ownership loss invalidates it. Increment the owning search's nullable export-erasure generation (null means zero) in the same transaction as removal/erasure; invalidate every affected search for account erasure. Download also rechecks current source/legal availability against the manifest before its first byte; withdrawal cannot be bypassed by a stored snapshot.

Store the snapshot as private `exports/<export UUID>/snapshot.json`, not a large DB JSON row; register locator/reservation before upload so failure leaves disposable work. Capture/upload has a 60-second total budget, no network under SQL locks. Reauthorize and compare invalidation generations before Ready. No storage key → **Export unavailable · Your data is unchanged**; AI keys are irrelevant.

Reuse DOCS reservations with a new nullable `export_id` reference, keeping their existing operation types: snapshot writes/reads, original reads, browser bytes and both transfer legs **count within its existing operation/transfer ceilings**, never another allowance. Reserve conservatively for cache misses before download. Temporary snapshots cap at **32 MiB globally**, one active per Plan, and count against aggregate Blob headroom until confirmed disposal. Unknown/insufficient headroom pauses export, never buys capacity or blocks cleanup. A maximum document export reserves about 144 MiB store reads and 144 MiB browser transfer plus overhead, against remaining DOCS quotas. Reuse the reservation identity inside `openBytes` to avoid charging its source leg twice; retries reserve again.

Ready issues a buyer-bound **15-minute** private app link `/exports/<32-byte random token>`, storing SHA-256 only. It is not a Blob URL or replacement for authentication. GET/HEAD/prefetch show generic confirmation and stream nothing. Explicit **Download ZIP** POST checks same origin, current session/buyer, expiry, source availability and invalidation generations, then streams. Check fences before each entry/final directory; each original goes through DOCS `openBytes` with `export` admission. For a shared-object entry, admit every included Document identity atomically before releasing its bytes.

Node handler: `maxDuration=300`, **240-second total stream budget**, abort propagation and bounded buffers; never buffer the ZIP. Control responses ≤256 KiB. Preserve DOCS' exact private/no-store/CDN, no-referrer, nosniff and attachment filename rules on success/errors; no 304/ranges, external viewer, browser/service-worker persistence or detached `after()` work. Immutable authenticated store caching remains allowed. Sanitize token paths from logs.

Shared limits: **one new export/search/rolling 24 hours**, one preparation/download in flight per export, **three download attempts** within its 15 minutes. Atomic DB reservations count failed/uncertain attempts; mutation retries return the same operation/deadline. Expiry/Discard invalidates immediately and queues snapshot disposal for next daily cleanup. No token recovery or automatic expiry extension.

Oversize fails before Ready: **This household exceeds the web export limit. Contact Realti support**. Timeout/abort yields no complete ZIP and a bounded retry; never label a partial file successful. These are explicit free-tier bounds, not an unlimited-volume promise. Capacity increases need owner review; no alternative host, local-agent bridge or paid queue is introduced.

## Search and account deletion (RLT-71)

### Confirmation and grace

Buyer gets **Delete search** in Search settings; every account, including a ROOM-only professional or someone with no scope, gets **Delete my account** in Account. Require a session created less than **24 hours** ago through existing passkey/email-code sign-in. Dialog confirmation is POST/action, never an email-link GET. Type exact search name or **DELETE** for account; trim/compare server-side. Client owner IDs are never authority.

Search copy: **This removes this household's homes, Plan, deal history, comments, notes and documents for everyone. Professionals lose access now. You have 7 days to undo. Download an export first if you need a copy.**

Account copy: **If you own a search, deleting your account also deletes that search and its household data. Other buyers' searches remain: your personal contributions are removed, while their shared purchase records keep erased attribution. You have 7 days to undo.** Show the owned search and affected scopes before confirmation; no ownership transfer or automatic export.

Create `pending` deletion with DB-time `purge_after = requested_at + 7 × 24 hours`, target snapshot, confirmation version and mutation UUID. Never store typed confirmation text. Repeated mutation/active target returns the existing deadline. Buyer-account deletion adopts an independent search request's earlier deadline for that search; show both dates. While account deletion is pending, search undo is blocked. Account undo cancels only search deletion it created, preserving independent deletion requests.

Search suspension commits with the request. Everyone except buyer's narrow recovery/status surface loses access, including partner/professionals. Stop writes, downloads, exports, upload publication, follow-on AI and unsent notifications. Revoke pending legacy/ROOM invitations/returns and professional participation/grants/attachment shares through CORE/ROOM, clear unfinished professional assignments, and retire search-agent access. Issued upload tokens may still place quarantine bytes until DOCS expiry; already handed-off streams/AI/mail cannot be recalled.

Buyer sees **Deletion scheduled · Undo before <full timestamp and zone>**, search name and Undo, not search contents. Account deletion revokes sessions through Better Auth and fences domain access globally. During grace, ordinary reauthentication leads only to `/account/deletion`; no workspace, signup, search creation or invite acceptance. Keep credentials/user until purge. Nonbuyer account suspension fences their scopes without destroying others' work or prematurely deleting membership history.

Undo requires fresh sign-in, same subject and `now < purge_after`, serialized with worker claim. At equality or after, no undo even if cleanup is delayed. Clear applicable fences, restoring only still-valid household/account access; never restore revoked invitations, professional Participants/grants/shares or independent removals/opt-outs. Search copy: **Search restored. Invite professionals again to share work.** No notification catch-up or restarted AI.

### Erasure stages

After grace, claim `erasing` with CAS/330-second lease; no user session needed. Lock legacy rows before Plan, then scoped children/objects in stable ID order, one Plan at a time. Domain transactions contain no network/Better Auth calls. Each idempotent stage commits cursor/lease generation, retaining fixed-code retry state.

**Search:** first preserve a cleanup manifest for DOCS objects/quarantine/upload paths with expiry/lease evidence, export snapshots, photos and incomplete photo-upload keys. Do not let cascades discard the only locator. Soft-remove Documents under DOCS locks, then remove search-owned data in bounded batches and root last: homes, photos/uploads, votes, notes, all comments, offers/events, invitations/memberships, Plan/facts, Deals/Participants, Steps/origins/events, grants/attachments, ROOM questions/answers, contact/wire evidence, DEAL intakes/versions/links/quotes, DOCS readings/private AI jobs, OFFER results/shares, home facts, access logs and scoped NOTIFY data. Legacy/empty searches without a physical Plan must work.

Use DOCS zero-live-reference disposal/deleting claims, one deletion for shared Plan/Deal bytes. Never delete another live reference. Wait out upload-token/verification leases, then reconcile late uploads. Use the correct document/photo/export adapter. Release storage reservations only on confirmed provider deletion/absence. Failure, unknown outcome or absent key retains `cleanup_pending`, locator and reservation; all reads remain denied. **Deletion complete** requires database and object cleanup, separate from provider backup retention.

**Nonowned households on account erasure:** remove memberships, Plan/Deal Participants, grants, attachment bindings, open assignments and all pending or historical legacy/ROOM invitations to the verified email through CORE/ROOM, including recipient email/name/company and return references. Delete their votes, authored household notes/home comments (including removed bodies), private correction content, personal profiles, preferences and return references. Erase their authored offer acknowledgement note, retaining offer state/time. Abandoned upload cleanup preserves locators; published Documents and original bytes stay with the household.

Shared ROOM questions/answers, completion notes, purchase facts/dates and signed PDFs remain household records with erased attribution. Account deletion cannot reliably remove mentions in others' text or rewrite signed originals; disclose this. Buyer can remove the document/search separately. Scrub SQL **and typed JSON** actor/recorder/authorizer IDs: `authorizedByUserId`, assignment changes, fact confirmations, mutation results, answers, readings, contract versions/intakes, option shares and RULES review/readiness/import projections. Set `completed_actor_erased` before nulling completion actor; preserve role/time. Invalidate active exports containing that person before scrubbing. RULES' `immutablePack` already removes reviewer identity from imported content; preserve hashes and scrub separate operational attribution.

**Legacy required user FKs:** shared `homes.saved_by_user_id`, `photos.uploaded_by_user_id`, `criteria.created_by_user_id`, `offer_intents.created_by_user_id` and `offer_intent_events.actor_user_id` cannot become null. Replace only these attribution references with **one global nonpersonal tombstone**, never another real member. Reviewed rollout seed: fixed user ID `realti:deleted-member:v1`, `deleted-member@realti.invalid`, null name/image, unverified, no session/account/passkey/membership. Block this identity in every auth/admission path. Render/export **Deleted member**, never its email or a member count. Keep no old-ID mapping. Delete restricting legacy memberships/invitations/contributions before deleting user. No old NOT NULL relaxation or ownership change.

### Better Auth integration

Keep public `/delete-user` and `/delete-user/callback` disabled/unavailable: they must not bypass grace or erase on GET. Realti actions schedule requests. Server-only `lib/account/delete-account.ts` wraps **`(await getAuth().$context).internalAdapter.deleteUser(userId)`** only for an expired, cleanup-ready `erasing` request, never arbitrary client/admin user IDs.

Installed **1.7.7** `dist/db/internal-adapter.mjs` deletes sessions/accounts/user through database hooks and invalidates cached sessions; `dist/api/routes/update-user.mjs` uses that primitive after endpoint callbacks. Internal invocation does **not** run endpoint `user.deleteUser.beforeDelete/afterDelete`; wrapper owns those preconditions. Add `databaseHooks.user.delete.before` requiring persisted cleanup-ready state; confirm user absence afterward. No forged session/request or raw SQL user delete. Integration tests pin installed behavior on upgrades. [Better Auth deletion/hooks](https://better-auth.com/docs/concepts/users-accounts), checked 2026-11-12, supplies public context; installed code establishes the worker seam.

Passkeys cascade with user. Remove that email's `email_dispatches`, OTP/magic-link/deletion verification rows using installed formats. Hold an `AUTH_SECRET` email HMAC (domain `data-rights-erasure-email:v1`, trimmed/lowercased verified email) only during final erasure to deny stale verification signup races; auth account/session creation hooks reject erasing subjects and reserved identity. Pending users may reauthenticate for recovery only. Drop the HMAC when purge finishes; a later signup is a new account without old access. Clear browser cookies/local sign-in hints on next visit. Device-saved passkeys are external; deleted server credentials no longer authenticate.

## Retention, backups and operation

| Data | Lifetime/erasure |
| --- | --- |
| Household data/originals/permitted outputs | Search lifetime, including terminal Deals, until explicit removal/deletion. Seven-day grace is only account/search deletion. Closing grants no DATA consent. |
| Individual DOCS removal/quarantine | Access denied immediately; next daily cleanup after DOCS reference/token/lease checks. No seven-day undo. |
| Access log | 90 days or earlier search purge; account purge erases actor linkage. Expired rows excluded on read immediately. |
| Export | Link 15 minutes or earlier invalidation. Snapshot disposed next daily cleanup; no second completed ZIP archive retained. |
| Mail/anti-abuse exceptions | Scoped data erased; minimal NOTIFY attempts remain 31 days, webhook receipts 90 days, HMAC suppressions until reviewed clearance. Drop unnecessary user/provider correlation, keep no email/body. These are pseudonymous, not anonymous. Existing shorter auth/ROOM limiter periods still apply. |
| Cleanup/restore receipts | Locators only until confirmed disposal. Then clear locator/hash and keep minimal target IDs/stage/counts/times for **35 days after completion**, then delete. Unfinished cleanup remains until finished. Global attribution tombstone has no per-person mapping. No indefinite identified archive or legal-hold feature. |
| External copies/transport records | Delivered email/downloaded copies cannot be recalled; provider records follow their terms. CI limits application diagnostics, not all provider infrastructure records. |

**Neon:** the design's current $0 plan is **Free**. [Plans](https://neon.com/docs/introduction/plans), checked **2026-11-12**, lists/defaults to **up to six hours instant-restore history, capped at 1 GB changes**, plus one manual snapshot. Launch supports up to seven days, Scale thirty; paid defaults differ. This is not private-project evidence: actual configured plan/window, branches and snapshots are **Not on file** here. Owner records them before enablement/publication; if different, change the displayed window first. No paid retention/settings change authorized.

[Backup/restore](https://neon.com/docs/guides/backup-restore), checked 2026-11-12, distinguishes history and branches. Live deletion does not scrub earlier PITR states, independent branches, snapshots or offline dumps. Create no per-export branch or household dump. Owner runbook inventories independent copies and removes affected data or retires those copies before recording backup cleanup verified; never blindly delete a shared branch. Restore-window expiry is not a physical-media overwrite guarantee.

**Blob:** [caching](https://vercel.com/docs/vercel-blob) documents up to **60 seconds** deletion propagation; app fences deny immediately despite authenticated store cache. [Vercel compliance](https://vercel.com/docs/security/compliance) publishes general **30-day infrastructure backups**, but establishes no per-Blob-object final-erasure deadline. Both checked **2026-11-12**. Do not claim every PDF is purged from backups in 30 days; provider-specific backup terms are an owner public-promise question. Label live erasure separately.

Add daily production Cron `/api/cron/data-rights`, `0 13 * * *`, independent of mail/AI/uploads. [Hobby Cron limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), checked 2026-11-12, permit daily jobs; timing is approximate with no automatic failed-run retry. Node `maxDuration=300`, 240-second budget, pages ≤100, stable cursor, 330-second lease; no start if another live lease exists. Require constant-time bearer `CRON_SECRET`, owner-selected production origin/project/generation, `VERCEL_ENV=production` and `TRUST_CLEANUP_ENABLED=true`; Preview/local never become workers. Resume tomorrow or owner-run the same bounded worker; no Actions dependency.

Erasure takes priority, oldest due first. Copy: **Erasure starts after <date>. Status stays here until database and file cleanup finish. Backup copies expire separately.** Last success older than 36 hours/stuck work: **Deletion delayed · Your data remains unavailable. Contact Realti support**, plus owner-visible counts/codes. No guaranteed 24-hour completion or false Done. Controls initially require deployed worker/rehearsal; after a later outage still accept/fence requests and show delay.

Before destructive cleanup, persist minimal intent receipt separately from Neon in immutable private Blob `erasures/<request UUID>/<stage UUID>.json`: opaque target IDs, stage/cutoff/times only. It is pseudonymous, owner-only and survives Neon PITR. Reserve at most **4 KiB per receipt**, eight stage receipts/request and **4 MiB globally** within aggregate free Blob headroom; no content/locators. At the cap, leave new requests fenced and queued rather than discard safety evidence. Failed receipt write leaves cleanup retryable. Terminal receipt precedes Complete. Remove receipts 35 days after completion; unfinished ones remain. Never expose their locators publicly.

Restore runbook: owner disables both apps' traffic/workers/mail/AI, reads surviving Blob receipts/manifests, restores privately, replays erasures, reconciles generated DOCS/photo/export namespaces for orphaned objects, and clears all restored sessions/invites/export capabilities before serving. Verify erased targets absent and live object references valid, then reenable. Do not retain/restore backups beyond the 35-day ledger. Rehearse locally with snapshots/fakes. Rollback/restore cannot reverse erasure obligations.

## Data and rollout

Server-only `lib/data-rights/` owns admission, export schemas/streaming, deletion stages and cleanup adapters; the auth wrapper lives with Account. Reuse CORE, DOCS reservations/disposal and PLAN attribution. No second household, matrix, serving protocol, AI client or state branch.

| Additive data | Minimum invariant |
| --- | --- |
| `document_access_events` | Fields/indexes above; append-only except explicit retention/erasure. |
| `household_exports` | UUID; nullable search/Plan/buyer FKs SET NULL and owning ID snapshots; state/mutation UUID, snapshot time/hash/locator/bytes, token hash/expiry, input manifest, invalidation generations, attempts/lease/disposal state. One active/Plan; no raw token/content. Survive parent deletion for disposal. |
| `data_deletion_requests` | UUID; checked kind, nullable target/requester FKs SET NULL plus snapshots, mutation UUID, requested/purge times, copy version, parent request, state/stage/cursor/lease, cancellation/completion and fixed error. Unique active target. No name/email/typed confirmation; transient email HMAC only as above. |
| `data_rights_runtime`, `data_rights_cleanup_objects` | Runtime worker identity/generation, lease/cursor/last-success and reviewed plan/window evidence/date. Cleanup operation, provider kind, object reference/locator, earliest safe deletion, status/retry/reservation; survive cascades, unique operation/object. Reference DOCS object authority rather than duplicate it. |
| Existing tables: nullable additions only | RLT-69 adds nullable search/user `deletion_request_id` UUID snapshots (no FK to a future table) and the common fence guard; null permits normal access until RLT-71 writes them. RLT-70 adds nullable search export-erasure generation. RLT-71 adds nullable erased-attribution markers where absent. Null preserves old writes. Add nullable DOCS export linkage without changing existing kind checks or creating a budget. |

UUIDs, checked states, indexed FKs, strict bounded JSON, UTC operations; locators never reach clients/telemetry. Inventory tests must reject a newly added user/scope FK or typed JSON reference without an export/erasure decision. Public immutable evidence is an explicit exclusion.

Both beta and production must deploy fences across search/ROOM/CORE guards, `requireMember`, direct readers/lists, action commit checks, upload publish, AI dispatch/publish, auth admission and NOTIFY selection/send. Never trust a layout or cached session alone. Dynamic pages read only with request-local memoization; actions/handlers reauthorize with awaited params. GET/HEAD/prefetch writes/sends nothing. Audited content opens are the explicit content-serving exception, not passive prefetch.

RLT-28 parser gains strict default-false **`TRUST_DELETION_ENABLED`**, **`TRUST_CLEANUP_ENABLED`**. Before enabling: owner deploys compatible readers/writers to both apps, retires old deployment URLs/rollback targets, drains in-flight work, records retention evidence and proves worker/recovery. Old code ignores nullable fences and cannot remain reachable. Rollback only to fence-aware code; retain requests/tables/cleanup obligations. Audit claims likewise await all readers; never backfill opens.

Implementation runs `npm run db:generate`/`db:check`; **new tables/nullable columns only**. Supply reviewed, dry-run-first, bounded idempotent apply script with shape checks and **only new statements**, tested locally on fresh/pre-change fixtures. Tombstone seed is separately reviewed/idempotent, not auth signup. Shared Neon has **no Drizzle migrations table**: never `db:migrate`, Better Auth migrator, historical replay, startup migration, automatic backfill or real-DB tests. Turning either flag off never lifts a persisted deletion fence or cancels an erasure obligation. Owner OK/application, deployment and enablement are separate. Agent never deploys production or changes settings.

## Mail, screens and policy

**No event email:** export ready/failed, deletion scheduled/completed, undo and professional removal send none. In-app POST/dialog is confirmation. Reauthentication uses existing auth mail through NOTIFY **RLT-55a** and CI caps, including **100 attempts/rolling 24 hours, 3,000/rolling 31 days**. TRUST adds zero envelopes under NOTIFY **60/24 hours, 1,800/31 days, six/recipient/24 hours**. Delivery failure neither reverses deletion nor claims a code was sent. Cancel queued scoped work and recheck fences immediately before every attempt.

Reuse Search settings, vault and Account tokens/components; strings in `lib/copy/data-rights.ts`. Show scheduled/cancelled/erasing/delayed/cleanup-pending/live-erased states separately from backup expiry. Preserve failed input, announce errors/progress, keyboard dialog/focus restoration, 44px targets, 320px layout and 200% zoom. No “All data permanently erased” badge. Contact support links to the owner-approved policy contact; until configured show status/help without a dead link. Contact setup is part of the publication/enablement gate, not a new support-ticket system.

Proposed `/privacy` copy is decided here, **publication subject to owner approval**. LEGAL owns full policy, operator/contact, processor list and legal review. No statutory compliance certification:

> **Your household's data**
>
> The buyer owns the workspace. Partners share household notes and documents. Professionals see only work and documents shared with their role and account. Removing someone stops future access; it cannot recall copies they saved.
>
> We never sell, route or score buyers for anyone and never take referral fees. We show property facts, not demographics, crime or neighborhood scores. We use no advertising trackers or session replay.
>
> We never train or fine-tune AI models on household or licensed listing data. Optional AI uses an approved no-retention route; otherwise it stays off. You choose when document excerpts are sent, and manual work remains available. Document AI consent is not closed-deal sharing consent.
>
> Our providers encrypt documents and database storage at rest. Realti and authorized service operators can process readable data; this is not end-to-end encryption. Notes remain readable to authorized database operators and in restored logical backups. Buyer and partners see the last 90 days of document access allowed through Realti, not proof of completed reading/downloads.
>
> The buyer can request one ZIP of saved homes, Plan, timelines, comments, household notes, purchase history and available original documents. The preview lists exclusions, including others' account/contact data, photo files and content without export permission. Downloads require the buyer's sign-in and a 15-minute private link, never an email attachment. Web export size/capacity limits are shown explicitly.
>
> The buyer can delete the search; anyone can delete their account. Confirmation gives seven days to undo. Deleting a buyer account also deletes its search, without transferring it to a partner. Search access ends when deletion is scheduled; after grace, live database/file cleanup starts and status remains until finished. Other buyers keep shared purchase records with erased attribution. Your votes, household notes and home comments are removed; shared questions, answers, completion history and signed documents may remain. We cannot erase recipients' copies or every mention in their records.
>
> Backups expire separately. On our documented Neon Free plan, restore history can retain old database data for up to six hours after live deletion, subject to its change-history cap. Independent branches/snapshots need separate cleanup; provider infrastructure backups follow provider terms. We do not promise immediate erasure of every backup. We prevent erased records from returning to service after restore. Minimal pseudonymous restore receipts remain 35 days after cleanup; limited mail-delivery/suppression records follow their stated periods. We keep no indefinite identified access archive or legal-hold feature.
>
> Vercel hosts the app/files and Neon the database. Email processes sign-in and requested service messages. Public property lookups receive necessary property location, not household notes/identity. Optional AI/error-monitoring follow their separate controls. Use the Realti support contact linked in the app about access, export, deletion or these limits.

Publish the six-hour sentence only after verifying Free-plan evidence; substitute actual window before publication if different. Full policy names enabled processors/terms, operator/contact and policy date. No blanket no-retention claim for hosting/mail/monitoring. DATA sharing needs its own later policy/consent amendment and stays off here.

## Verification and PR plan

Each implementation PR first observes a failing `describe("docs/specs/data-rights.md", ...)` test. Use synthetic files/person canaries, fake time/transports, Vitest/PGlite and applicable Playwright/axe. Separate-session races use disposable local Postgres, never Neon. Run relevant checks, types/lint and shipped CI-hardening lanes; finish with no open review findings. This docs task changes no tests/config and does not wait for billing-blocked Actions jobs.

All rows require approved RLT-15, **CORE RLT-34 after RLT-103**, CI **RLT-28/29/30**, and **RULES RLT-36/RLT-104/RLT-37** typed evidence/public-private boundaries. PLAN **RLT-44/46**, generation/review **RLT-45/RLT-110** and UI **RLT-111** supply existing intake/events/controls. Rights require no AI RLT-38 key, paid adapter or state readiness. Missing facts retain source/as-of and **Not on file** with the owning professional.

| PR / dependency | Changes | First failing test and proof | Schema / owner action |
| --- | --- | --- | --- |
| **RLT-69:** DOCS **RLT-60 byte protocol, RLT-117 vault/attachments, RLT-62 page/AI reader**; ROOM **RLT-63/64** scopes. | Audit admission, all reader hooks, household log, encryption claim and retention helper. | `tests/data-rights/access-log.test.ts`: **“Failed audit commit releases no bytes or text.”** All actions/roles, store-cache hits, one underlying read/one row, copy identities, HEAD/prefetch, revocation races, no-content canaries and exact DOCS headers. | Audit table and nullable fence snapshots/guard. Owner approves/applies new SQL, verifies private store/provider evidence and upgrades all readers before claim. RLT-71 schedules cleanup; until then owner invokes same retention helper. |
| **RLT-70:** RLT-69; DOCS **60/117/62**, ROOM **63/64**; consume ROOM 65, DEAL 57–59, COST 48 and OFFER 67/68 as present. | Typed inclusion/snapshot/stream ZIP, private authorization, capacity/rate accounting, invalidation and UI. Later table owners extend the inventory test before shipping. | `tests/data-rights/export.test.ts`: **“Only buyer exports every retained Deal and original PDF in one ZIP.”** Unzip/assert sections/hashes/provenance, exclusions, source/identity erasure races, expired token, >4.5 MB bounded streaming, limits/abort/attempts and no partial success. | Export/cleanup tables, nullable generations and reservation references. Owner approves/applies SQL and verifies free headroom; no new mail/service/AI allowance. |
| **RLT-71a:** RLT-69/70, CORE **34**, ROOM **63/64**, NOTIFY **RLT-55a/55b/56** cancellation/metering; RULES **36/104/37** attribution. | Confirmation/grace/undo, every fence, deletion stages, legacy attribution and Better Auth wrapper. Keep activation off. | `tests/data-rights/deletion.test.ts`: **“Buyer account deletes its search; partner account cannot delete another buyer's search.”** Exact grace/freshness boundaries, undo/claim/create/invite races, every restricting FK, JSON authorizers, completion marker, tombstone auth denial and actual Better Auth credential/session erasure. | Requests/runtime, nullable markers and reviewed seed; fences already exist from RLT-69. Owner OK/applies SQL/seed, upgrades both apps, retires/drains old URLs and records fence-aware rollback minimum. |
| **RLT-71b:** 71a; DOCS disposal/photo adapter; NOTIFY cancellation proof, no live-mail prerequisite. | Daily disposal/retention, independent receipts/restore reconciliation, delayed states, verified retention and approved policy. | `tests/data-rights/erasure.test.ts`: **“Crash after row deletion still removes every Blob; restore cannot resurrect the household.”** Late uploads, shared-object races, photo/export disposal, missing key/uncertain delete, failed receipt, lease/Preview denial, cursor restart, local restore and fake-clock retention. | Reuse tables. Owner verifies plan/window/branches/snapshots/provider backup limits, approves policy/contact, configures production cron at manual deploy and rehearses before enabling. |

Only RLT-71 splits: auth/FK/permission erasure and durable external disposal/restore/public-policy rollout need separate reviews. One deletion outcome remains; split tracker created only after spec approval. UI/cascade alone completes neither. Verify every ROOM profile/upload/authorizer, DEAL private evidence, PLAN/COST/OFFER recorder JSON, RULES public separation and NOTIFY cancellation seam.

## Open questions for the owner

- **Threat model/privacy:** recommend provider-managed encryption at $0 with the explicit operator/logical-backup exposure; application encryption/paid KMS needs a separate design/quote.
- **Retention/public promise:** recommend seven-day undo, 90-day access history and 35-day restore receipts with stated exceptions; verify deployed Neon window and independent copies, and obtain Blob-specific terms before promising a final backup-erasure date. Free permits up to six hours/1 GB changes; no paid retention upgrade recommended.
- **Policy publication:** recommend the proposed copy after LEGAL review and actual processor/operator/contact/retention/worker evidence; closed-deal sharing stays off.
- **Capacity/money:** recommend $0 and explicit web export limits under DOCS ceilings; any larger-capacity plan needs a measured hosting/storage/transfer quote first, no automatic upgrade or paid key service. At current free capacity, originals fit DOCS' 128 MiB Plan bound; oversized metadata/insufficient shared quota yields the specified unavailable state.
