# Data rights, security and privacy

| | |
| --- | --- |
| **Status** | Proposed; docs only. Product implementation follows approval. |
| **Spec path** | `docs/specs/data-rights.md` |
| **Tracking** | [RLT-15](https://linear.app/jongodb/issue/RLT-15), P3 TRUST; [RLT-69](https://linear.app/jongodb/issue/RLT-69), [RLT-70](https://linear.app/jongodb/issue/RLT-70), [RLT-71](https://linear.app/jongodb/issue/RLT-71). |
| **Depends on** | [Vision](product-vision.md#data-rights-security-privacy), TRUST roadmap and Principles 1, 4, 8–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [DOCS](documents.md), [ROOM](deal-room.md), [DEAL](deal-timeline.md), [COST](cash-to-close.md), [PA](state-pa.md), [PROP](property-facts.md), [OFFER](offer-options.md), [CI](ci-hardening.md). |
| **Amends** | [Shared-search security and data handling](shared-search.md#security-and-privacy): replaces implicit plaintext-backup risk acceptance and operational-SQL account deletion with the explicit threat model and erasure contract below. Lifts [sign-in and account](sign-in-and-account.md)'s account-deletion exclusion. Adds audit admission to DOCS' existing reader. |

## Problem and decisions

The buyer owns the workspace but cannot export it, see who opened a document or erase it safely. Removing a professional ends access, not retention. Database cascades cannot remove Blob objects, and live deletion cannot immediately erase historical backups.

Decisions made in this spec:

| Decision | One-line reason |
| --- | --- |
| Provider-managed at-rest encryption; no application content key or paid KMS. | Meets encrypted storage while preserving DOCS direct uploads, verification and original signed bytes. |
| Disclose readable data to authorized operators and logical backups. | Disk encryption does not protect against stolen credentials or a compromised application. |
| Buyer and partners read the log; only buyer exports or deletes a search. | Household visibility and buyer administrative authority remain distinct. |
| Commit the log before releasing content; fail closed. | Best-effort asynchronous logging cannot account for every admitted open. |
| One streamed ZIP from a metadata snapshot and guarded originals. | Avoids a second PDF archive and the nonstreamed Function response limit. |
| After each export reservation, leave at least half of every shared DOCS rolling allowance unused. | An export or retry must not starve document downloads, verification or AI reads. |
| Give each audit row its own ID and share an invocation ID across its Documents. | Shared-object reads need several rows without collisions. |
| Stored excerpts are guarded but are not logged as document opens. | PLAN reads and existing reading quotes must not become a second page-view tracker. |
| Scheduling fences access; execution revokes it. | Undo restores valid permissions without reversing independent removals. |
| Delete completed upload bookkeeping; tombstone nullable offer actors. | Both otherwise block account deletion. |
| Keep home-photo files outside the ZIP, with metadata and links to each home's page. | Photos would consume shared document-transfer capacity. |
| Keep receipts in the private photo store; erase database rows without the DOCS key. | Document-storage outages must not retain live database records. |
| Recent sign-in, explicit confirmation, seven-day undo. | Destruction needs a deliberate action without depending on email delivery. |
| Buyer-account deletion includes their search; no automatic transfer. | A partner must not silently become the data owner. |
| Other members' account deletion preserves shared purchase records with erased attribution. | Leaving cannot destroy another buyer's deal or professional contributions. |
| Wrap Better Auth's own deletion primitive after cleanup. | Auth owns user, account and session lifecycle. |
| Daily resumable cleanup, temporary receipts, no indefinite identified audit or legal hold. | Erasure must survive inactivity, failures and restores at $0. |
| Send one security notice when account deletion is scheduled; no search deletion or export mail. | The verified mailbox should hear about possible session misuse without exposing household content. |

On current main (`4f27e11`), RLT-34 and RLT-37 are merged. TRUST extends `planContext`, `withContext`, `retireParticipant` and `reconcileSearchParticipants` in `lib/deals/context.ts`, and `requireMember` and `requirePlanAccess` in `lib/authz.ts`. Better Auth **1.7.7** in `lib/auth.ts` has 30-day sessions, 24-hour freshness, no cookie cache and deletion disabled. Search settings only rename; photos already use private Blob.

## Ownership and handoffs

Keep CORE's roles, invitation epochs, locks and revocation, including ROOM's exclusive Plan lender or Deal scope. TRUST adds deletion fences to reads, actions, lists and background work. Sessions and old capabilities never override them.

| Upstream handoff | Answer in this spec |
| --- | --- |
| CORE Document identity and actor erasure | Audit each identity even when bytes are shared; preserve time and role, set completion erasure markers, and save locators before cascades. |
| DOCS encryption, pre-byte admission and disposal | Keep its byte format, reader, headers, cache and reference-aware disposal. Add admission before content and daily cleanup after token and lease expiry. |
| ROOM profiles, scopes, uploads, invitations and answers | Fence before revocation; preserve household contributions, erase identity and whole invitation rows, and scrub `authorizedByUserId` in JSON. |
| DEAL immutable evidence and versions | Export retained evidence and erase it with the search. Account erasure removes recorder identity; document removal masks quotes without changing dates. |
| PLAN, COST and OFFER facts, history and shares | Export retained contexts and erase them with the search; scrub recorder and assignment references. Recalculate nothing. |
| RULES corrections and review attribution | Erase private correction content and identity. Retain public evidence, hashes and deidentified review dates and basis. |
| NOTIFY preferences, uniqueness keys and suppression | Delete scoped records; retain only the bounded exceptions below. Add one account security notice. |
| PROP and PA public data | Erase home-bound facts and household links. Keep independent public catalogs and area data; never reconstruct erased household associations. |

**P4 DATA owns closed-deal opt-in, withdrawal and county aggregates of at least ten deals.** Closing, export and AI consent imply no DATA consent. Add no analytics contribution or consent field here. DATA must supply its own export and erasure adapter before using household records.

## Encryption and threat model (RLT-69)

Independently checked **2026-11-12**; these are verification dates, not inspection of deployed settings.

| Primary source | Verified fact and consequence |
| --- | --- |
| [Vercel Blob security](https://vercel.com/docs/vercel-blob/security), [private storage](https://vercel.com/docs/vercel-blob/private-storage), [Data encryption](https://vercel.com/docs/security/compliance#data-encryption) | Stored files use AES-256, decrypted on retrieval. Private reads require authentication; current hosted SDKs default to OIDC, while DOCS keeps its explicit credential adapter. The app supplies user authorization. Covers originals, quarantine and export snapshots at rest. |
| [Neon security overview](https://neon.com/docs/security/security-overview), [security](https://neon.com/security) | Customer data uses AES-256 at rest with provider-managed keys and rotation; connections require TLS. Includes database storage without individually encrypting columns. |

**DOCS' private Blob satisfies RLT-69's encrypted-at-rest criterion.** Copy: **Documents are encrypted at rest by our storage provider. Realti checks access each time you open a document.** Do not claim end-to-end encryption or buyer-held keys.

Protect against cross-household access, excessive professional scope, removed members, leaked links and content in diagnostics. Provider encryption protects media, not stolen SQL or store credentials, authorized operators, or a compromised application or provider. The log cannot observe provider-console reads. Restrict credentials to the server and owner; do not claim complete emergency-access auditing. Recipients can save copies.

Shared-search's backup risk is revisited explicitly: notes remain logically plaintext to the app, SQL operators and restored logical backups, although storage media is encrypted. This narrower model is subject to the owner privacy question before publication. Apply CI's positive telemetry allowlist; no content in logs, fixtures, replay, ads or public rules. Existing approved AI privacy gates remain mandatory.

Providers manage content keys and their lifecycle; there is no application content key. Store and database credentials are env secrets, never database rows or client DTOs. Owner rotates them in both environments and drains old readers before revocation. Lost credentials pause access until recovery; this is not cryptographic erasure. Never rotate `AUTH_SECRET` for storage. Application encryption or paid KMS requires a separate design and price approval; no dormant integration ships.

## Document access log (RLT-69)

An **open** admits original bytes or freshly derived page text. Each read has a server-generated `read_invocation_id`; each event has its own UUID. Unique **`(read_invocation_id, document_id_snapshot)`** permits several Document identities for one shared-object read. Retrying uses a new invocation; constructing an unopened capability logs nothing. A client key cannot suppress later opens.

| Path | Logged action |
| --- | --- |
| DOCS attachment GET, household or professional | `download`, one per admitted response, with the actual actor and role. DOCS serves attachments, not inline PDFs. |
| Guarded page or citation detail that freshly reads the original | `view`, once for that content read. Metadata, HEAD, lists, log screens, prefetch and denied requests are not opens. Never prefetch document content. |
| DOCS or DEAL AI source read | `ai_read`, with the initiating household actor and server-owned purpose. A source read does not prove provider transmission. Local quote checking uses `view` with purpose `quote_check` when it reads the original. |
| Export original | `export` for every admitted Document identity. One shared-object ZIP entry has one read invocation and a separate row for each included Document. Each download retry logs again. |
| Quarantine verification | `verification`, attributed to the uploader and role, with the upload and Document identity. Label it a system check, not human reading or AI transmission. Cleanup and HEAD consume no content. |

**Stored excerpts are not opens:** DOCS reading quotes, `steps.source_quote`, other retained excerpts and saved AI output remain under current guards but create no access event. This preserves PLAN's rule against logging ordinary reads.

DOCS read options carry a server-owned action and purpose, default `view`. Pass one invocation through `readDocumentPages` to `openBytes`; log each Document once. Browser input establishes no actor, role, time or authority.

**Exact hook:** `lib/documents/files.ts`'s `openBytes()` obtains the immutable store stream without consuming or releasing it. The admission transaction takes **`FOR SHARE` on the actor's `user` row, then the owning `searches` row**, before existing legacy and Plan locks. Recheck both fences, scope, availability and hash; insert event rows and await commit before returning bytes, parsing or returning text. Scheduling write-locks the same rows in the same order and rechecks authority. SHARE conflicts with plain fence UPDATE; KEY SHARE does not. No admission may commit after suspension. Test both orders with independent Postgres sessions.

If insertion or commit fails, cancel the stream and return `access_log_unavailable`, HTTP 503: **We couldn't record this document access. Try again.** Verification calls this helper after intent and assignment checks, before consuming quarantine bytes, without declaring them Available. Keep network I/O outside locks; no `after()`, stdout, queue or best-effort substitute.

Keep DOCS reservations, dispatch guards and publication guards. Cache hits still require admission. Preserve `Cache-Control: private, no-store, max-age=0`, `CDN-Cache-Control: no-store` and `Vercel-CDN-Cache-Control: no-store`; no 304 or shared app cache. Immutable store caching grants no access. Revocation cannot recall handed-off bytes. Admission may precede cancellation or transfer failure; a store-open failure consuming no content has no row. Claim no transaction spanning Blob and Postgres.

`document_access_events` stores row UUID, invocation ID, Plan FK CASCADE, nullable Deal, Document and Participant FKs SET NULL, required Document UUID snapshot, nullable actor FK SET NULL, canonical role, checked action and purpose, DB time, optional upload or export reference, and `actor_erased_at`. Index Plan and Document snapshot by time and row UUID. Copy no name, email, IP, user-agent, title, URL, locator, hash or text. Guard current identity projections; use **Removed document**, **Deleted member · <role>**, or a household or role label, never email.

Buyer and partners get **Document access** in the vault and detail, newest first, keyset pages of 50, with document and action filters. Others receive no navigation, rows or counts under CORE denials. Retain 90 days or until earlier search erasure; account purge removes actor linkage but keeps role and time. Ordinary code inserts only. Erasure may scrub; reads exclude expiry immediately and daily cleanup removes rows.

The runtime's nullable **`access_log_started_at`** starts null. Admission always runs on upgraded readers; this is only the completeness switch. After upgrading every deployed reader and retiring old URLs, the owner records current DB time with a reviewed script. Before then show **Logging coverage not yet verified**. Afterward show events since the later of capture time and the 90-day boundary: **Logging started <capture time>. Earlier access: Not on file.** An unlogged reader requires clearing the claim and recording a new start after repair, never invented coverage.

Log-screen copy: **Records views that read the original, downloads, AI reads, exports and upload checks allowed by Realti. A row does not prove completed reading or download. Viewing stored excerpts is not logged.**

## Household export (RLT-70)

Search settings → **Your data → Export household** is buyer-only, with a session created less than **24 hours** ago; otherwise use existing sign-in confirmation. Partners see **The buyer can export this household.** Other roles get no export data. Include the enduring Plan and every retained Deal, including closed, terminated and Earlier work.

Preview: **This copy includes household notes, money inputs, questions, answers, offer requests and original documents. Keep it somewhere private. Other edits may be up to 15 minutes stale. Uploaded photo files are not included; save them from each home's page. A maximum-size ZIP needs about 5.6 Mbit/s sustained download speed to finish within 240 seconds.** List the other exclusions below. There is no recipient picker, professional export endpoint, public sharing or email attachment.

### Format and contents

Deliver `realti-household-<export UUID>.zip`: UTF-8 JSON, `schemaVersion:1`, UTC operation times, unchanged local dates and original PDFs without recompression. README explains formats, omissions and lack of import or restore support. Manifest records capture time, counts, availability, Document-to-file mappings, original hashes and sizes. ZIP paths use UUIDs; user titles remain JSON strings. Use a maintained streaming ZIP library with bounded buffers and backpressure.

| Files | Contents and limits |
| --- | --- |
| `search.json`, `homes.json` | Brief, saved homes, facts, source URLs, provenance, existing criteria if present, votes and live comments. Export home-bound PROP data through its positive schemas, preserving sources, as-of dates, check dates and gaps. Never fetch sources. In `homes.json`, list each uploaded photo with its photo ID, home ID, order and upload date from `photos.created_at`. |
| `notes.json` | All buyer-visible household notes, including partners' notes. There are no separate private notes for individual members. Exclude other searches, account data and removed comment bodies. |
| `offers.json` | Household offer requests, including drafts, sent, acknowledged and withdrawn requests, all notes and their status history from `offer_intent_events`. Use export-local person references for attribution, never another person's email or auth ID. |
| `plan.json`, `timeline.json`, `history.json` | Facts and intake with retained COST and OFFER contexts, Steps, origins, confirmed dates and conventions, completion and event history, DEAL intakes, versions, private evidence and links. Include terminal history and off-app-copy gaps. Do not recalculate. |
| `questions.json`, `readings.json`, `options.json` | Household-visible ROOM questions and answers, DOCS contact and wire-check history, current checked DOCS and DEAL AI output, citations and coverage, and household OFFER results and shares. Preserve existing source and legal guards. Restricted results become explicit unavailable entries. Exclude prompts, hidden reasoning, rejected output and provider dumps. |
| `documents.json`, `documents/<object UUID>.pdf` | Metadata, attachments and grants by local person reference, with exact available originals. Source and Deal copies may map to one file. Metadata-only entries say **File: Not on file · Ask the document provider.** No quarantine, rejected, removed, blocked or corrupt bytes. |
| `people.json`, `access-log.json` | Retained 90-day log, local person IDs, display names and roles needed for attribution, and the buyer's own email. No other person's email, company profile, auth IDs, invitation tokens, device details or other-client data. Preserve erased attribution. |

Apply current source guards to quotes in Steps, intakes, history, answers and readings; removed or blocked sources become unavailable. Exclude uploaded photo files and hotlinked listing photos **to protect shared DOCS transfer capacity**. Keep listing URLs as links.

Licensed payloads need affirmative export rights; otherwise give source and date with **Not included · Source export permission not on file · Ask your agent for a permitted copy**. Disabled Regrid and ATTOM make no calls. Exclude full state packs, owner-only snapshots, others' corrections and provider logs. Include relevant pinned rule versions, dates, permitted excerpts and links. Signed PDFs never become public-pack evidence.

### Snapshot, private delivery and limits

Checked **2026-11-12**: [Function limits](https://vercel.com/docs/functions/limitations) cap nonstreamed bodies at 4.5 MB and exempt streamed responses; [Hobby fluid duration](https://vercel.com/docs/functions/configuring-functions/duration) permits 300 seconds including streaming. Owner verifies the deployed timeout is **300 seconds** before enablement. Installed Next **16.4.6** handler, params, caching, `after()` and duration guides were read after `npm ci`.

Capture a read-only repeatable-read metadata snapshot within **30 seconds**, pinning immutable Document and object IDs. Limits: **16 MiB metadata, 100 Documents, 128 MiB distinct originals and 160 MiB ZIP**, including overhead. Never truncate or omit an available original to fit. Capture and snapshot upload together have **60 seconds**, with no network I/O under SQL locks. The log snapshot excludes this download's admissions.

The search's nullable export generation treats null as zero. Increment it atomically for **Document removal or block, Deal or Plan deletion, account erasure, and search erasure**; account erasure affects every relevant search. Other edits may remain stale for 15 minutes, as the preview says. Check generation, ownership, source availability and legal permission before bytes, each file and final directory. A mismatch invalidates the copy.

Store the snapshot at private `exports/<export UUID>/snapshot.json`. Register its locator and reservation before upload for crash recovery. Reauthorize and compare generations before Ready. A missing DOCS credential shows **Export unavailable right now. Download your documents from the vault.** The vault retains its own unavailable state while that credential is absent. No AI key is required.

Reuse DOCS reservations with nullable `export_id`; keep existing operation types. Count snapshot writes and reads, original reads, browser bytes and both transfer legs. Reserve each source leg once and pass its reservation to `openBytes`; retries reserve again. Assume cache misses and include archive and control overhead. Snapshots have a **32 MiB global limit**, one active per Plan, and consume Blob headroom until confirmed disposal.

**Protect ordinary document access:** preparation and every download attempt or retry require **at least half of each shared rolling 30-day DOCS allowance remaining after the full worst-case reservation**: 100 of 200 advanced operations, 500 of 1,000 simple operations, 0.25 GB of each 0.5 GB read and browser-response cap, and 0.5 GB of the 1 GB Fast Origin Transfer cap. Count all households, beta and production usage and reservations. Check and reserve atomically under DOCS' budget lock. Allow equality; deny one byte or operation below it. Also check storage and actual provider headroom. Unknown headroom or a failed boundary shows **Export unavailable right now. Download your documents from the vault.** This rule does not block cleanup.

Ready returns `/exports/<32-byte random token>` for 15 minutes, bound to the buyer, storing only SHA-256. It is not a Blob URL or authentication. GET, HEAD and prefetch show generic confirmation. **Download ZIP** POST checks same origin, session, buyer, expiry, generation and inputs. Originals use DOCS `openBytes` with `export`; a shared object admits every included Document under one invocation before bytes.

Node uses `maxDuration=300`, a 240-second stream budget, abort propagation and bounded buffers. Control responses are at most 256 KiB. Keep DOCS' no-store, no-referrer, nosniff and attachment filename rules on success and error. No ZIP buffering, 304, ranges, external viewer, browser persistence, service-worker copy or detached `after()`. Immutable store caching remains allowed. Sanitize token paths. Slower than 5.6 Mbit/s may time out at maximum size.

Limits are one new export per search per rolling 24 hours, one preparation or download in flight per export and three download attempts in 15 minutes. The half-left rule can deny an attempt sooner. Count failed and uncertain reservations. Mutation retries return the same operation and deadline. Expiry or Discard invalidates immediately and queues daily disposal; no token recovery or extension.

Oversize fails before Ready: **This household exceeds the web export limit. Download your documents from the vault.** Timeout or abort permits only a bounded retry, never partial success. Capacity increases need owner review; add no alternative host, local-agent bridge or paid queue.

## Search and account deletion (RLT-71)

### Confirmation, suspension and undo

Buyer gets **Delete search** in Search settings. Every account, including professionals and users without active scope, gets **Delete my account** in Account. Require a session under **24 hours** old through existing passkey or email-code sign-in. After a dialog, confirm by POST or action with the exact search name or **DELETE** for an account; trim and compare server-side. Never authorize from client owner IDs or erase on email-link GET.

Search copy: **This removes this household's homes, Plan, deal history, comments, notes and documents for everyone. Access is suspended now. You have 7 days to undo. Download an export first if you need a copy.**

Account copy: **If you own a search, deleting your account also deletes that search and its household data. Other buyers' searches remain: your personal contributions are removed, while their shared purchase records keep erased attribution. You have 7 days to undo. We will send a security notice to your verified email address.** Show the owned search and affected scopes before confirmation. Do not transfer ownership or export automatically. A session less than 24 hours old could still be hijacked; the security notice is an additional safeguard, not proof that the owner initiated deletion.

Create a `pending` request: DB-time `purge_after = requested_at + 7 × 24 hours`, target snapshot, confirmation version and mutation UUID, without typed confirmation text. Repeated mutations or an active target return its original deadline. Buyer-account deletion preserves an earlier independent search deadline; show both dates. Block search undo while buyer-account deletion is pending. Account undo cancels only search deletion it created.

Commit the request and fence together with write locks conflicting with admission. Stop protected content, writes, exports, upload publication, subsequent AI work and unsent scoped notifications. Preserve memberships, Participants, assignments, grants, invitations and returns during grace. Neither call `retireParticipant` nor let `reconcileSearchParticipants` treat suspension as stale participation. Revoke only at execution.

| Existing access | At search scheduling | On search undo | At execution after grace |
| --- | --- | --- | --- |
| Partner | Fence all search and Deal content and actions; retain membership. | Restore still-valid membership and grants. | Delete membership and search-owned data. |
| Family or friend | Fence home, vote and comment access; retain membership. | Restore still-valid search access, never Plan or document access. | Delete membership and search-owned data. |
| Legacy `realtor` membership | Fence search and Deal access; retain membership and invite epoch. | Restore current agent access if independently still valid. | Revoke membership and associated participation, then delete the search's rows. |
| Professional Participants, including a Plan lender when ROOM exists | Fence work, document access and pending acceptance in that scope; retain Participants, assignments and shares. | Restore current Participants and shares unless separately removed or revoked. | Retire Participants, clear unfinished assignments and revoke grants, attachment shares, invitations and returns before deletion. |

Current buyer, partners, family and search agents see **The buyer scheduled this search for deletion on <date>**, without search contents. Deal-only professionals get generic unavailable work; outsiders receive not-found. Buyer recovery also shows search name, deadline and **Undo deletion**.

Account scheduling revokes sessions through Better Auth and fences the account. Grace-period sign-in permits only status and Undo at `/account/deletion`, not workspace access, search creation or invitation acceptance. Keep credentials until purge. A professional's Participants and grants remain fenced; undo restores them unless independently removed by the household. Issued upload tokens can put quarantine bytes until DOCS expiry. Handed-off streams, AI calls and mail cannot be recalled.

Undo requires fresh sign-in, the same subject and `now < purge_after`, serialized with the worker claim. Equality or delayed cleanup grants no extension. Clear applicable fences without reversing independent membership, invitation, Participant, grant or preference removal. Show **Deletion cancelled. Your current access is restored.** Resume normal notifications without catch-up; restart no AI run.

### Erasure stages and user references

After grace, claim `erasing` by CAS with a **330-second lease**, without a user session. Lock legacy rows before Plan, then children and objects in stable ID order, one Plan at a time. Keep network I/O and Better Auth outside domain transactions. Idempotent stages commit cursors, check lease generation and retain fixed-code retry state.

Before cascades, preserve locators and token or lease evidence for DOCS objects, quarantine, uploads, export snapshots, photos and incomplete photo uploads in the database manifest. Archive receipts as below; a missing DOCS credential does not block database erasure.

For a search, soft-remove Documents under DOCS locks, then erase scoped data in bounded batches, deleting the root last: homes, photos and upload bookkeeping, votes, household notes, all comments, offers and events, invitations, memberships, Plan and facts, Deals, Participants, Steps, origins and events, grants and attachments, ROOM questions and answers, contact and wire evidence, DEAL intakes, versions, links and quotes, DOCS readings and private AI jobs, OFFER results and shares, home facts, access logs and scoped NOTIFY records. Empty or legacy searches without a physical Plan must work.

Use DOCS' zero-live-reference disposal and deleting claims: shared copies need one deletion, never destroy another live reference. Wait out upload tokens and verification leases; reconcile late uploads through the proper document, photo or export adapter. Release reservations only on confirmed deletion or absence. Failures, unknown outcomes and missing credentials leave denied `cleanup_pending` objects with locators and reservations. Database erasure may finish first. **Deletion complete** requires both phases and the restore receipt; backup retention remains separate.

In other households, remove the account's memberships, Participants, grants, attachment bindings and unfinished assignments. Delete **entire legacy and ROOM invitation rows**, pending or historical, where it was inviter, accepting user or verified recipient; cascade returns and selections. Blanking identity fields is insufficient. That invitation history is lost, but others' accepted participation and grants remain. Reconcile the fenced user's invitation epochs.

Delete votes, authored household notes and home comments including removed bodies, private corrections, profiles, preferences and return references. RLT-38 supplies the bounded `eraseAccountCorrections(userId, {db})` adapter: RLT-71 account cleanup must call it in this phase, on the same already-open transaction connection, before Better Auth deletes the user. The primitive never issues BEGIN, COMMIT, or ROLLBACK; the caller owns commit and must roll back on failure, so correction cleanup and the remaining account stages commit together. It applies transaction-local search-path and 2-second lock / 10-second statement timeouts to that transaction. For standalone use only, `eraseAccountCorrectionsStandalone(userId, {db})` accepts a dedicated connection with no open transaction and provides BEGIN/COMMIT/rollback around the same primitive. The account-erasure registry continues to reference the in-transaction primitive. It atomically and idempotently removes correction content and identity, retaining only the rule/version/category/date/disposition tombstone and advancing revision. It is not a search-erasure stage. The final user-FK deletion scrub remains a backstop if the phase is skipped. **Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.** Erase authored offer acknowledgement notes but retain status and time. Delete **completed `photo_uploads` rows** as spent bookkeeping; `photos` keeps the photo. Manifest incomplete uploads before removing their rows. Published Documents and originals remain household records.

Retain shared ROOM questions and answers, completion notes, purchase facts, dates and signed PDFs with erased attribution. Do not rewrite originals or promise to remove mentions in others' text; buyer can separately remove documents or the search. Invalidate affected exports, then scrub SQL and typed-JSON actors, recorders and authorizers, including `authorizedByUserId`, assignment changes, fact confirmations, mutation results, answers, readings, contract versions, intakes, option shares and RULES review, readiness and imports. Set `completed_actor_erased` before clearing a Step's completed actor; retain role and time. RULES' `immutablePack` already strips reviewers; preserve immutable hashes and scrub operational attribution.

Inventory of **every legacy foreign key to `user`** in `lib/db/schema.ts`; clean up `NO ACTION` references before Better Auth deletes the user.

| Legacy reference | Current deletion action | Account-erasure action |
| --- | --- | --- |
| `session.user_id` | Required; CASCADE. | Better Auth deletes sessions and invalidates cached session references. |
| `account.user_id` | Required; CASCADE. | Better Auth deletes linked accounts. |
| `passkey.user_id` | Required; CASCADE. | User deletion removes server credentials. |
| `searches.owner_user_id` | Required; NO ACTION. | Erase the owned search before the user. |
| `memberships.user_id` | Required; NO ACTION. | Remove and delete all memberships. |
| `invitations.invited_by_user_id` | Required; NO ACTION. | Delete the user's invitations, including rows in other households; that invitation history is lost. |
| `homes.saved_by_user_id` | Required; NO ACTION. | Replace retained attribution with the global tombstone. |
| `photos.uploaded_by_user_id` | Required; NO ACTION. | Replace retained attribution with the tombstone; keep the photo. |
| `criteria.created_by_user_id` | Required; NO ACTION. | Replace retained attribution with the tombstone if the table still exists. |
| `votes.user_id` | Required; NO ACTION. | Delete the user's votes. |
| `household_notes.author_user_id` | Required; NO ACTION. | Delete the user's notes. |
| `comments.author_user_id` | Required; NO ACTION. | Delete the user's comments, including soft-deleted bodies. |
| `offer_intents.created_by_user_id` | Required; NO ACTION. | Replace retained attribution with the tombstone. |
| `offer_intents.acknowledged_by_user_id` | Nullable; NO ACTION. | Set to the tombstone, not null; preserve the user reference expected by older production readers. |
| `offer_intents.withdrawn_by_user_id` | Nullable; NO ACTION. | Set to the tombstone for the same compatibility reason. |
| `offer_intent_events.actor_user_id` | Required; NO ACTION. | Replace retained attribution with the tombstone. |
| `photo_uploads.uploaded_by_user_id` | Required; NO ACTION. | Delete completed bookkeeping; manifest and remove incomplete uploads before deleting the user. |

CORE's `participants.user_id` cascades. Its inviter, Deal creator, Document uploader, Step assignee and creator, grant issuer and completed actor use SET NULL; set the completion erasure marker first. `state_pack_releases.imported_by` uses SET NULL with the existing attribution-to-`erased` trigger; preserve immutable content. Later nullable references follow their schemas and the inventory test.

The seven retained legacy actor columns use one nonpersonal tombstone, never another member: idempotent reviewed seed ID `realti:deleted-member:v1`, email `deleted-member@realti.invalid`, null name and image, unverified, no session, account, passkey or membership. Reject it in auth and admission. Render and export **Deleted member**; hide its synthetic email and exclude it from member counts. Keep no erased-ID mapping. Relax no NOT NULL constraint or ownership rule.

### Better Auth integration

Add **`/delete-user` and `/delete-user/callback` to `disabledPaths`** beside email-OTP exclusions in `lib/auth.ts`. Keep `user.deleteUser.enabled` off. Actions only schedule; public endpoints cannot bypass grace or erase on GET.

Server-only `lib/account/delete-account.ts` first checks expired grace, `erasing` state, completed database cleanup with preserved disposal manifests, and lease ownership. Pending Blob disposal does not block this phase. Then obtain `const context = await getAuth().$context`, call `context.internalAdapter.deleteUser(userId)`, then **`context.internalAdapter.deleteUserSessions(userId)`**. Verify user absence before recording auth erasure. No client or arbitrary-user admin caller, forged session or raw SQL user deletion.

Installed **1.7.7** runs **beforeDelete → deleteUser → deleteUserSessions → afterDelete**, clearing cookies before afterDelete. The adapter deletes sessions and accounts before the user and its database hooks. `databaseHooks.user.delete.before` must **throw** if cleanup preconditions fail; false silently leaves a user without credentials. The wrapper pre-check is primary; the throwing hook is additional protection. Direct adapter calls skip endpoint `user.deleteUser.beforeDelete` and `afterDelete`, so share their preconditions with the wrapper. Pin ordering, thrown failure and absence checks on upgrades. [Better Auth deletion and hooks](https://better-auth.com/docs/concepts/users-accounts), checked 2026-11-12; installed code establishes the worker API.

Before deleting the user, remove its email's `email_dispatches`, OTP, magic-link and deletion-verification rows using installed formats. Removing verification rows first closes the stale-code window. Admission rejects erasing subjects and the tombstone; pending users authenticate only for recovery. Later permitted signup inherits no access. Owner removes the address from `SIGNUP_ALLOWLIST` in every live environment; addressed invitations are already deleted. Clear cookies and local sign-in hints on its next visit. Device passkeys remain external but no longer authenticate.

## Retention, backups and operation

| Data | Retention and erasure |
| --- | --- |
| Household data, originals and permitted outputs | Search lifetime, including terminal Deals, until explicit removal or deletion. Seven-day grace applies only to account and search deletion. Closing grants no DATA consent. |
| Individually removed Documents and quarantine | Deny access immediately. Run daily disposal after DOCS checks for references, upload tokens and leases. There is no seven-day undo for individual removal. |
| Access log | 90 days or earlier search purge. Account purge removes actor linkage. Exclude expired events on reads immediately. |
| Export snapshots and `household_exports` rows | The link expires after 15 minutes or earlier invalidation. Clear its token hash and invalidate access then; dispose its snapshot on the next cleanup. Keep only the row's operation IDs, target snapshots, counters, dates and outcome for **31 days after expiry, failure or Discard**, then delete it. Pending disposal retains only needed locators and reservations until confirmed, even beyond 31 days. No completed ZIP archive is stored. |
| `data_deletion_requests` | Keep active or unfinished requests until erasure and required disposal finish. Remove identifying target and requester links when no longer needed. Delete minimal terminal request rows **35 days after completion or cancellation**. Cancellation has no erasure receipt. Unfinished object or receipt work keeps the minimal request until resolved; it never grants access. |
| RLT-56 capture and digest identities | Register `search_changes`, `notification_warning_observations`, `notification_digest_items` and the recipient’s `notification_preferences.digest_access_baseline`. Export only the requesting owner’s baseline, never another recipient’s tracking state; internal journals and consumed keys are not export DTOs. Erase digest keys before opportunities and envelopes, warning observations before Steps, and journal rows before search/resources. Account cleanup clears nullable journal attribution; resource/search deletion cascades. Journal retention is four complete Monday 11:45 UTC windows plus the current window in bounded pages; warning baselines and consumed selection keys survive normal cleanup, with expired selection event times cleared. |
| Mail and anti-abuse exceptions | Erase scoped data. Keep minimal NOTIFY attempts for 31 days, webhook receipts for 90 days, and HMAC suppressions until reviewed clearance. Drop unnecessary user and provider correlation; retain no body or email. These records are pseudonymous, not anonymous. Existing shorter auth and ROOM limiter periods still apply. |
| Cleanup records and restore receipts | Retain locators only until confirmed disposal. Then clear locators and hashes, retain minimal target IDs, stage, counts and times for **35 days after completion**, and delete them. Unfinished cleanup stays until resolved. The global attribution tombstone has no personal mapping. There is no indefinite identified archive or legal-hold feature. |
| External copies and transport records | Delivered email and saved copies cannot be recalled. Providers retain infrastructure records under their terms; CI's restrictions cover application diagnostics. |

**Neon:** use **Free** at $0. [Plans](https://neon.com/docs/introduction/plans), checked **2026-11-12**: **up to six hours of history, capped at 1 GB of changes**, and one manual snapshot. Launch supports seven days and Scale thirty; paid defaults differ. Deployed plan, window, branches and snapshots are **Not on file**. Owner records them and corrects displayed retention before enablement and publication. No paid upgrade or settings change is authorized.

[Backup and restore](https://neon.com/docs/guides/backup-restore), checked 2026-11-12: PITR, snapshots and branches are separate, and restore creates a backup branch of the pre-restore state. Inventory and reconcile it alongside independent branches, manual snapshots and offline dumps. Live deletion does not scrub these copies. Export creates no branch or dump. Owner erases affected data or retires copies before verifying backup cleanup, without blindly deleting shared branches. History expiry does not guarantee physical-media overwrite.

**Blob:** [caching](https://vercel.com/docs/vercel-blob) gives deletion propagation up to **60 seconds**; app fences deny immediately. [Vercel compliance](https://vercel.com/docs/security/compliance) describes general **30-day infrastructure backups**, without a final-erasure deadline for individual Blob objects. Both checked **2026-11-12**. Do not promise PDF backup erasure in thirty days. Label live erasure separately; provider backup terms remain an owner question.

Add one daily production Cron at `/api/cron/data-rights`, schedule `0 13 * * *`, independent of mail, AI and uploads. [Hobby Cron limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) permit daily jobs. [Managing Cron Jobs](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) says failed invocations are not retried and delivery can run twice or be missed. Both pages, checked **2026-11-12**, call Cron Jobs a legacy feature moving to Schedules; do not switch schedulers here. Timing is approximate.

Node worker: `maxDuration=300`, 240-second budget, pages of at most 100 rows or objects, stable cursor and 330-second lease. Do not start with a live lease. Constant-time verify bearer `CRON_SECRET`; require the selected production origin and project, `VERCEL_ENV=production` and `TRUST_CLEANUP_ENABLED=true`. Runtime **generation** is an increasing configuration integer; compare on claim, commit and finalization to reject work from an earlier configuration. Preview and local cannot elect themselves. Stage identities, leases and reconciliation handle duplicate delivery. Resume next day or by owner invocation of the same bounded worker, independently of GitHub Actions.

Give oldest due erasures priority. Copy: **Erasure starts after <date>. Status stays here until database and file cleanup finish. Backup copies expire separately.** A last-success time older than 36 hours or stuck work shows **Deletion delayed · Your data stays unavailable while Realti retries.**, with only counts and fixed codes in the owner view. Never promise completion within 24 hours or falsely show Done. Initial enablement requires a deployed worker and rehearsal; a later outage must still accept and fence deletion requests.

### Receipt storage and missing credentials

Persist intent and cleanup manifest in `data_deletion_requests` first. Archive immutable receipts at `erasures/<request UUID>/<stage UUID>.json` in **the existing private home-photo Blob store using `BLOB_READ_WRITE_TOKEN`**, separate from `DOCS_BLOB_READ_WRITE_TOKEN`'s document store. Owner verifies it is private; create no store or account. Receipts are pseudonymous, owner-only and independent of Neon PITR: opaque target IDs, cutoff, stage and times, no content or locators.

Receipt limits: **4 KiB each**, eight stages per request, **4 MiB globally**. Each write, retry or uncertain attempt reserves **one DOCS advanced operation from the shared 200 per rolling 30 days**, plus provider headroom, even in the photo store. Exhaustion queues archiving. Remove receipts 35 days after completion; unresolved work remains. Never expose locators.

With the **DOCS credential absent**, erase database rows and archive receipts in the photo store; retain document locators and reservations until disposal is confirmed. Photo and export adapters likewise retain work needing absent credentials. If receipt credentials or capacity are unavailable, keep intent and archive-pending state in the database and **still erase live database rows**. Full deletion and restore verification await independent receipts and disposal. Before any restore, owner preserves the current intent ledger outside Neon and reconciles pending archives; without evidence, traffic stays disabled. Archive failure cannot waive restore safety or block live database erasure.

The DOCS reconciler's generated path set remains **`documents/` only**. It must exclude **`exports/` and `erasures/`**. TRUST owns the separate export snapshot and receipt cleanup adapters and their retention clocks. Photo cleanup handles generated `homes/` paths only. No adapter sweeps another feature's namespace.

Restore runbook: disable traffic, workers, mail and AI in both apps; preserve the current intent ledger and read the independent receipts; restore privately; inventory the automatically created pre-restore backup branch as well as every retained copy; replay erasures in those copies or retire them. Reconcile orphaned generated objects through the separate namespace adapters, and clear all restored sessions, invitations and export capabilities before serving. Verify erased targets are absent and live object references are valid, then reenable. Retain or restore no backup older than the 35-day safety ledger. Rehearse locally with snapshots and fakes. Restore and application rollback never reverse erasure obligations.

**Inventory quarantine during replay.** Any pending or erasing request with `last_error='inventory'` blocks replay verification, including an existing request or a request for another household that is absent from the supplied ledger. Keep traffic disabled. The replay CLI prints the count and these fixed manual owner steps; it prints no actual request IDs and does not execute the inspection or clear statements:

1. Inspect quarantined requests privately:

   ```sql
   select id, stage, search_id_snapshot from data_deletion_requests where last_error='inventory' and state in ('pending','erasing');
   ```

2. Repair the cause: unknown stage, `searches.deletion_request_id` not pointing to the request, or unregistered table rows. Clearing the error alone is not a repair.

   **For an unknown stage only**, restart from the first stage and clear its cursor while retaining `inventory`. The first stage is currently `adopt_output_manifests`, from `erasureStages[0].name`. **Never change stage without clearing cursor in the same update.** Bind `$1` to the one inspected request:

   ```sql
   update data_deletion_requests set stage='adopt_output_manifests', cursor=null where id=$1 and last_error='inventory';
   ```

3. After repairing and inspecting the cause, clear the inventory error for **one inspected request**, binding `$1` to that request's ID:

   ```sql
   update data_deletion_requests set last_error=null where id=$1 and last_error='inventory';
   ```

   For either statement in psql 16+, omit the final semicolon and leave the statement in the query buffer, then use `\bind <id>` followed by `\g`, replacing `<id>` with the one inspected request ID. Alternatively, replace `$1` in the statement with that ID as a quoted SQL literal.

4. Rerun the same command with the same ledger.

For a CLI **Replay unfinished** result, including one with zero quarantined requests, rerun the same command with the same ledger after the required repair or owner review. If the library finished and cleared `replay_ledger_hash`, rerunning reimports the whole ledger; otherwise it continues from the durable cursor. An unfinished CLI result does not guarantee that the cursor remains. Ledger integrity rejections, including stale evidence, cancelled requests or deadline mismatches, still stop for owner review and may require new evidence; the rerun instruction does not require accepting that ledger. The printed clear statement is manual; rerunning does not repair the underlying cause or waive the restore checks above.

## Data and rollout

Server-only `lib/data-rights/` supplies admission, export schemas, streaming, deletion stages and cleanup adapters. The Better Auth wrapper stays with Account. Reuse CORE, DOCS reservations and disposal, and PLAN attribution; add no second household, authorization matrix, serving protocol, AI client or state-specific branch.

| Additive data | Required fields and invariants |
| --- | --- |
| `document_access_events` | Admission fields and indexes above. Ordinary operation is append-only; explicit retention and erasure may scrub or delete. |
| `household_exports` | UUID, nullable search, Plan and buyer FKs SET NULL with owning snapshots; state, mutation UUID, snapshot time, hash, locator and size; token hash and expiry; input manifest and generation; attempts, lease and disposal state. One active export per Plan. No raw token or content; disposal survives parent deletion. |
| `data_deletion_requests` | UUID, checked target kind, nullable target and requester FKs SET NULL with snapshots, mutation UUID, request and purge times, copy version, parent request, state, stage, cursor, lease, cancellation, completion, fixed error and security-notice state. One active request per target. No copied name, email or confirmation text. |
| `data_rights_runtime` | Singleton with `access_log_started_at` from RLT-69. RLT-71 adds worker origin, project, configuration generation, lease, cursor, last-success time and verified plan, restore window and check date. |
| `data_rights_cleanup_objects` | Operation and provider kind, object reference or locator, earliest safe delete, state, retry and reservation. Unique operation and object; survive cascades. Reference DOCS object authority rather than duplicate it. |
| Nullable additions | RLT-69 adds `deletion_request_id` UUID snapshots to search and user, without FKs to a future table, and the common guard. Null permits normal access. RLT-70 adds search export generation and nullable DOCS export linkage. RLT-71 adds missing erasure markers. Existing kind checks and budgets do not change. |

Use UUID keys, checked states, indexed FKs, bounded strict JSON and UTC operation times. Locators never reach clients or telemetry. Inventory tests reject any new user or scope FK or typed JSON reference lacking an export and erasure decision; public immutable evidence is an explicit exclusion.

Both apps need fences in CORE and ROOM guards, `requireMember`, direct readers and lists, action commit checks, upload publication, AI dispatch and publication, auth admission, and NOTIFY selection and sending. A layout or cached session is insufficient. Dynamic pages use request-local memoization; actions and handlers reauthorize and await params. Passive GET, HEAD and prefetch never mutate or send. An explicit audited original-content GET is the exception, never passive prefetch.

RLT-28's parser gains strict default-false `TRUST_DELETION_ENABLED` and `TRUST_CLEANUP_ENABLED`. Owner enables only after deploying both apps, retiring older URLs and rollback targets, draining requests, verifying retention and proving the worker and restore runbook. Old code ignores nullable fences and cannot stay reachable. Rollback requires fence-aware code; disabling a flag never clears existing fences or erasure obligations. Keep additive data. Audit completeness follows its separate capture switch.

Implementation runs `npm run db:generate` and `npm run db:check`. Add tables and nullable columns only. Supply a reviewed, bounded, idempotent, dry-run-first script with shape checks applying **only new statements**, tested on fresh and pre-change local fixtures. Review the tombstone seed separately; never create it through auth signup. Shared Neon has **no Drizzle migrations table**: never run `db:migrate`, the Better Auth migrator, replay, startup migration, automatic backfill or real-DB tests. Owner approval, schema application, deployment and enablement are separate. Agents never deploy production or change Vercel settings.

## Mail, screens and policy

**NOTIFY amendment:** add one transactional security notice for a scheduled account deletion, addressed only to that account's verified email; search deletion, export events, undo, completion and professional removal send no new mail.

After the scheduling transaction commits, attempt the notice promptly without holding database locks. Use subject **Realti: account deletion scheduled**. Body: **Account deletion was scheduled on <full request timestamp>. Erasure starts after <full purge timestamp>. Sign in to cancel before that time if you did not request this.** Link **Sign in to cancel** to the validated canonical origin's `/account/deletion`, with ordinary sign-in and no deletion token, search name, document or other household detail. The link grants no permission and GET never cancels. Record notice state on the deletion request and deduplicate by request UUID. Repeating the scheduling mutation sends no additional notice.

Use the existing mailer and RLT-118 (55a) reservation and suppression primitives when present. If they have not landed, RLT-71a adopts the minimum compatible shared primitives from that contract rather than creating another mail system or waiting for reminders and digests. The owner must deploy their metering to every writer before live use. Reserve at most **one provider attempt per deletion request**. If quota or configuration prevents an attempt, keep the notice pending for the bounded worker while the account still exists. Never send after account erasure. Failed or uncertain attempts are not blindly repeated; show **Security notice unavailable** or **Sent to email provider**, never delivery proof. Suppression or mail failure cannot undo a committed request or block erasure. Missing keys never cause a paid purchase.

The notice counts toward shared **100 attempts per rolling 24 hours and 3,000 per rolling 31 days**, and, conservatively, the **60 envelopes per rolling 24 hours, 1,800 per rolling 31 days and six per recipient per rolling 24 hours** ceilings. It is not an optional subscription, needs no reminder or digest opt-in, and carries no postal-footer requirement; retain global delivery suppression. Reauthentication mail keeps CI's existing caps and the shared attempt budget. Cancel scoped queued mail at suspension and recheck fences immediately before each provider attempt. No other event mail is added.

Reuse existing Search settings, vault and Account components and tokens; strings live in `lib/copy/data-rights.ts`. Distinguish scheduled, cancelled, erasing, delayed, cleanup pending and live erasure from backup expiry. Retain failed input, announce errors and progress, restore keyboard focus after dialogs, and support 44px targets, 320px width and 200% zoom. Never show **All data permanently erased**. Support links use the owner-approved policy contact; until configured show status and help without a dead link. This is a publication and enablement requirement, not a support-ticket system.

Proposed `/privacy` copy is decided here, **publication subject to owner approval**. LEGAL owns full policy, operator and contact, processor list and legal review. No statutory compliance certification:

> **Your household's data**
>
> The buyer owns the workspace. Partners share household notes and documents. Professionals see only work and documents shared with their role and account. Removing someone stops future access; it cannot recall copies they saved. We keep household data until the buyer deletes it.
>
> We never sell, route or score buyers for anyone and never take referral fees. We show property facts, not demographics, crime or neighborhood scores. We use no advertising trackers or session replay.
>
> We never train or fine-tune AI models on household or licensed listing data. Optional AI uses an approved no-retention route; otherwise it stays off. You choose when document excerpts are sent, and manual work remains available. Document AI consent is not closed-deal sharing consent.
>
> Our providers encrypt documents and database storage at rest. Realti and authorized service operators can process readable data; this is not end-to-end encryption. Notes remain readable to authorized database operators and in restored logical backups. Buyer and partners can see the last 90 days of logged views that read original documents, downloads, AI reads, exports and upload checks, starting when verified logging began. These records do not prove completed reading or download. Viewing stored excerpts is not logged; their existing access restrictions still apply.
>
> The buyer can request one ZIP of saved homes, the Plan, timelines, comments, household notes, purchase history, offer requests and available original documents. The preview lists exclusions, including other members' account and contact data, photo files and content without export permission. Save uploaded photos from each home's page. Downloads require the buyer to sign in and use a private link that expires after 15 minutes. We never send an export as an email attachment. We show the web export's size and capacity limits before download.
>
> The buyer can delete the search, and anyone can delete their account. Confirmation gives seven days to undo. Deleting a buyer account also deletes its search, without transferring it to a partner. Scheduling search deletion suspends access; undo restores access that is still valid. We revoke participation and remove the live database records and files after grace. Status remains until cleanup finishes. We send one security notice to the verified address when account deletion is scheduled, with the date and a link to sign in to cancel. Search deletion sends no email. Other buyers keep shared purchase records with erased attribution. Your votes, household notes and home comments are removed; shared questions, answers, completion history and signed documents may remain. We cannot erase recipients' copies or every mention in their records.
>
> Backups expire separately. On our Neon Free plan, restore history can retain old database data for up to six hours after live deletion, subject to its change-history cap. Branches, including the backup created during a restore, and manual snapshots need separate cleanup. Provider infrastructure backups follow provider terms. We do not promise immediate erasure of every backup. We prevent erased records from returning to service after restore. Minimal pseudonymous restore receipts remain for 35 days after cleanup. Limited mail delivery and suppression records follow their stated retention periods. We keep no indefinite identified access archive or legal-hold feature.
>
> Vercel hosts the application and private files. Neon hosts the database. Our email provider handles sign-in and requested service messages, including the account-deletion security notice. Public property lookups receive the necessary property location, but no household notes or identity. Optional AI services and error monitoring follow their separate controls. Use the Realti support contact linked in the application about access, export, deletion or these limits.

Publish the six-hour sentence only after verifying the Free-plan evidence; substitute the actual window before publication if different. The full policy names enabled processors and their terms, the operator, contact and policy date. Hosting, mail and monitoring are not covered by a blanket no-retention claim. DATA sharing needs its own later policy and consent amendment and stays off here.

## Verification and PR plan

Each PR starts with a failing `describe("docs/specs/data-rights.md", ...)` test. Use synthetic files and person canaries, fake time and transports, Vitest, PGlite and applicable Playwright and axe. Race tests use separate sessions on disposable local Postgres, never Neon. Run relevant checks, types, lint and shipped CI-hardening lanes; leave no open review findings. The contracts above are acceptance criteria, including row retention and all upstream adapters.

All rows require approved RLT-15 and the existing CORE RLT-34 after RLT-103, CI RLT-28, RLT-29 and RLT-30 contracts, and RULES RLT-36, RLT-104 and RLT-37 evidence boundaries. TRUST introduces no AI RLT-38 key requirement, paid adapter or state-readiness gate. Missing facts retain their source, as-of date and **Not on file** with the responsible professional.

**PLAN dependencies are soft for every TRUST row:** integrate RLT-44 intake and events, RLT-46 completion, RLT-45 generation, RLT-110 review, and RLT-111 UI as present. Export and erasure use CORE facts and metadata before those additions; no absent event table becomes fabricated history. **ROOM dependencies are RLT-63 (63a), RLT-119 (63b), and RLT-64**, integrated as present. RLT-119 owns invitations, sign-in returns, profiles and admission that erasure must cover. **NOTIFY dependencies are RLT-118 (55a), RLT-55 (55b), and RLT-56**, integrated as present, with the security notice's minimum shared transport primitives as specified above. Neither AI reading nor scheduled mail is a private-beta prerequisite.

Each later feature must ship its registered export and erasure adapter and inventory test before its table or new scope is enabled. Soft means integrate all existing data, not skip a table that already holds private data. A table not yet shipped is an explicit absent capability, not a hard dependency.

| PR and dependencies | Changes | First failing test and required proof | Schema and owner action |
| --- | --- | --- | --- |
| **RLT-69. Hard:** DOCS RLT-60 and RLT-117. **Soft:** DOCS RLT-62, ROOM and NOTIFY as present. | Admission, household log, capture start and encryption claim. `openBytes` covers later readers. | `tests/data-rights/access-log.test.ts`: **Failed audit commit releases no bytes or text.** Prove shared-invocation uniqueness, unlogged excerpts, cache hits, passive requests, role guards and DOCS headers. Race SHARE admission against suspension in both orders. | Audit and runtime tables, nullable fence snapshots. Owner applies SQL, verifies private storage and upgrades all readers before setting capture time. Until RLT-71, owner runs daily retention with the same helper. |
| **RLT-70. Hard:** RLT-69, DOCS RLT-60 and RLT-117. **Soft:** DOCS RLT-62, ROOM, PLAN, DEAL RLT-57 through RLT-59, COST RLT-48, OFFER RLT-67 and RLT-68 as present. | Snapshot ZIP, originals, offers, private delivery, invalidation, capacity and photo exclusions. | `tests/data-rights/export.test.ts`: **Only buyer exports every retained Deal, offer history and original PDF in one ZIP.** Unzip to check hashes, sources and exclusions. **Allow exactly half the DOCS allowance remaining; deny the next byte or operation.** Test races, invalidation, staleness, expiry, streaming above 4.5 MB, timeout, retry ceilings and incomplete transfers. | Export and cleanup tables, nullable generation and reservation links. Owner applies SQL, verifies 300-second deployed timeout and free headroom. No new service or AI allowance. |
| **RLT-71a. Hard:** RLT-69 and RLT-70. **Soft:** DOCS RLT-62, ROOM, PLAN and NOTIFY as present. | Seven-day confirmation, fences, undo, erasure adapters, legacy-reference cleanup, auth wrapper and security notice; activation off. | `tests/data-rights/deletion.test.ts`: **Buyer account deletes its search; partner account cannot delete another buyer's.** Test all roles and undo, independent removals, exact boundaries, every FK, whole invitation removal, JSON authorizers, tombstone rejection, throwing hook, adapter order and mail dedupe and caps. | Requests, nullable markers and reviewed tombstone seed; reuse RLT-69 fences. Adopt minimum RLT-118 primitives if absent. Owner applies SQL and seed, upgrades both apps, retires old URLs, drains writes and records the rollback minimum. |
| **RLT-71b. Hard:** RLT-71a and DOCS disposal with existing photo adapter. **Soft:** NOTIFY as present. | Daily cleanup, receipts, restore replay, delayed states, retention evidence and policy. | `tests/data-rights/erasure.test.ts`: **Crash after row deletion still disposes every object; restore cannot resurrect the household.** Test missing DOCS key and receipt failure, operation charging, namespaces, late uploads, shared objects, uncertain outcomes, leases, duplicate delivery, cursor restart, retention and the pre-restore backup branch. | Reuse tables. Owner verifies retention, every copy and receipt store, approves policy and contact, rehearses and enables the worker at manual deployment. Remove deleted addresses from live signup allowlists. |

RLT-71 alone is split because auth and database erasure need a separate review from external disposal, restore safety and policy rollout. Both rows retain one deletion outcome; create the split tracker after spec approval. A UI or SQL cascade does not complete deletion. Verify every upstream handoff, including ROOM authorizers, DEAL evidence, PLAN, COST and OFFER recorder JSON, RULES public evidence separation and NOTIFY cancellation.

## Open questions for the owner

- **Threat model and privacy:** recommend provider-managed encryption at $0 with explicit operator and logical-backup exposure; application encryption or paid KMS needs a separate design and quote.
- **Retention and public promise:** recommend seven-day undo, 90-day access history and 35-day restore receipts with stated exceptions; verify deployed Neon window and independent copies, and obtain Blob-specific terms before promising a final backup-erasure date. Free permits up to six hours and 1 GB changes; no paid retention upgrade recommended.
- **Policy publication:** recommend this copy after LEGAL review and verification of processors, operator, contact, retention and worker operation; closed-deal sharing stays off.
- **Capacity and money:** recommend $0 with the remaining-half export rule and existing DOCS allowances: 0.5 GB of Blob reads, 0.5 GB of browser responses and 1 GB of Fast Origin Transfer across all households per rolling 30 days. A typical 50-PDF export at 2 MiB each plus 1 MiB metadata reserves about 101 MiB per transfer leg: **21.18% per attempt, 63.54% for three**. A maximum 128 MiB of originals plus 16 MiB metadata reserves about 144 MiB per leg: **30.20% per attempt, 90.60% for three**. Fast Origin Transfer counts both legs, giving the same percentages of its 1 GB cap; full reservations include archive and control overhead. With no other usage, the half-left rule permits at most two typical attempts or one maximum attempt. The three-attempt figures describe demand, not permission to consume those caps. Keep photos outside the ZIP. Larger capacity needs a measured hosting, storage and transfer quote and separate approval; no automatic upgrade or paid key service.
