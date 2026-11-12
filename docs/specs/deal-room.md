# Deal room

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Product code follows approval. |
| **Spec path** | `docs/specs/deal-room.md` |
| **Tracking** | [RLT-13](https://linear.app/jongodb/issue/RLT-13), P2 ROOM; outcomes RLT-63, RLT-64 and RLT-65. |
| **Depends on** | [Product vision](product-vision.md), Who is in a deal, ROOM and Principles 1, 3, 7–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PA](state-pa.md), [PROP](property-facts.md), [CI](ci-hardening.md), [sign-in](sign-in-and-account.md). |
| **Extends** | CORE's Participant/invite-acceptance seam for Plan-scoped lenders; DOCS' household-only contribution protocol for assigned professionals; PLAN's local Ask panel into one Step-backed question. Other upstream permissions remain authoritative. |

## Problem and decisions

The household needs scoped professional help from pre-approval through closing, with human answers distinct from Realti explanations. Neither a professional account nor a shared link should expose the household workspace.

Decisions made in this spec:

| Decision | One-line reason |
| --- | --- |
| Separate pending professional invitations from account-bound Participants. | An email address or bearer link is neither an account nor enrollment authority. |
| A pre-contract lender joins one Plan; each Deal requires fresh acceptance. | Preserve pre-approval without search membership or inherited contract access. |
| Keep CORE's lender `F ∪ O`, light-role `O`, and Document grant rules. | Being a professional does not grant the household's private workspace. |
| Invite scope and selected Step assignments are confirmed by the buyer. | Joining cannot claim someone else's work or silently share attachments. |
| Reuse Better Auth's existing email code and account. | No password, registration form, second identity system or guest access is needed. |
| Reuse DOCS' verified upload protocol, bound to a personally assigned Step. | Professional contribution must have the same checks and revocation fences as household upload. |
| Ask tasks are ordinary manual PLAN Steps with a private question extension. | Reuse owners, dates, completion, history and reminders without exposing question text through a wider Step projection. |
| No immediate question, answer or document email. | Existing opt-in Step counts suffice; private content stays behind authorization. |
| Closing retains authorized post-closing work; termination freezes history. | Match CORE without promising a new retention or automatic-erasure policy. |

Participation is **free for every professional, forever** (Principle 3). Buyer alone invites/removes; partner manages/completes Steps. No payment, referral or adoption gate. TRUST RLT-15 owns access log, export, retention and erasure.

## Existing contracts and scope

At main **43dc0b1** (read **2026-11-12**), CORE tables exist; `lib/authz.ts` still checks search memberships and `lib/plans/`/`lib/deals/` are absent. Home/search pages use membership and Census/PROP DTOs. `app/page.tsx` offers Create search to accounts without one; ROOM must add its scoped entry without using a home DTO.

Read CORE RLT-34 [PR #15](https://github.com/JongoDB/realti/pull/15), `feature/rlt-34-deal-commands` **a0f0871**. Its internal `enrollFromVerifiedInvite` currently opens a transaction: extract a transaction-taking primitive for atomic acceptance/assignment. Reuse its contexts, role adapter, locks, membership/invite-epoch fences and denial codes.

Read RULES RLT-37 `feature/rlt-37-source-ingestion` **7ff8714**, DEAL [PR #22](https://github.com/JongoDB/realti/pull/22) branch `chore/rlt-11-deal-timeline-spec` **3ffc0dd**, and DOCS [PR #23](https://github.com/JongoDB/realti/pull/23) branch `chore/rlt-12-documents-spec` **54344b4**. RULES public-source ingestion never receives questions/private files. Consume approved DEAL/DOCS readers, timeline, sharing and disposal; no competing implementation here.

### Scope and visibility

`F` is a Step whose stored domain is `financing`; `O` is personal assignment to the effective same-scope participant; `S` is an explicit exact-Participant Document grant; `A` is CORE's valid participant-bound light-role attachment share. Role ownership alone never grants access. Read and mutation permissions apply to rows, counts, serialized props, source excerpts, history and direct requests.

| Viewer/scope | Room data and actions |
| --- | --- |
| Buyer/partner | Household Plan/Deal data under CORE. Both assign and complete work; only buyer issues/revokes invitations, removes participants and explicitly grants/revokes/removes Documents. |
| Active search agent | Existing homes/Plan/sent-offer permissions unchanged, no household notes, draft offers, unshared options or COST estimate. Deal Steps require its exact Deal Participant; Documents require `S`. Completes only `O`. |
| Lender on a Deal | CORE exactly: summary id/status/address; participant names/roles only; Steps `F ∪ O`, completion only `O`; Documents only `S`. No full Plan, search homes, votes/comments/notes/offers, raw facts, COST values or other money. |
| Lender on a Plan | Deliberate extension of CORE's pre-contract row: only null-Deal Steps `F ∪ O` in this Plan, completion only `O`, and Plan Documents with `S`. No Deal rows, homes/address preview, full Plan/facts, search name, people list, offers, money or automatically shared documents. Header is **Financing checklist · Before contract**. |
| Title company, attorney, inspector, insurance agent | One exact Deal Participant. Only `O` Steps and their permitted sources; minimal id/status/address summary only while an accessible Step exists. No participant list. Documents `A ∪ S`, including a separately granted Document without a Step, through DOCS detail. Explicit grants do not grant Step or summary access. |
| Family, anonymous, removed or wrong scope | No room/Plan/Deal/Document/question data or counts. Family's existing home/PROP permissions do not extend. |

Keep distinct `title`, `attorney`, `inspector`, `insurance`; no Plan light role. CORE permits one active professional capacity/account/exact scope; change role by removal and new acceptance. Separate Plans/Deals use separate Participants, even for one account. Preserve incompatible household/family/search-agent checks; add no legacy membership/invitation role.

Plan lender guards extend only assignment, grants, removal/reconciliation and effective-participant queries for the scope above. No `/s/*` access. PLAN context/origin/read-only restrictions still apply; no refresh/generation on reads. Independently guard every Document source; no private clauses/estimate values in wider Step text.

## Buyer invitations (RLT-63 foundation; RLT-64 light roles)

PLAN detail adds **People in this deal**, or **People helping with your Plan** before contract. Buyer **Invite a professional** collects Email, optional Name/Company, role and exact scope; before contract only **Lender · Financing checklist**. Partner sees participation and assignment controls. Agents keep the legacy `realtor` invite and CORE buyer enrollment into existing Deals; no ROOM agent invite row or inferred historical enrollment.

Select **Steps to assign when they join**, maximum **50**, same-scope actionable unfinished Steps with matching owner_role; unanswered household-owned Ask Steps requesting this role are the exception. Show owner/due state. Zero is allowed: lender may read F; light role sees **No steps assigned** and only separately granted Documents. Inviting alone shares nothing.

Before **Create invitation**, show access summary, selected work, **Taking part is free**, and all light-role attachment consequences: **Shared with <name or role> because it's attached to their step**. Lender/agent attachments grant no S. Selection authorizes later assignment, not access now.

### Delivery and lifecycle

1. Trim/lowercase validated email, preserving aliases. Authorize buyer/scope/caps/Steps, then create a pending row. An already-active participant email in this household's authorized roster returns **Already taking part**; no account-existence lookup or enrollment by email. **Copy invitation link** appears once in the creation response: random **32-byte hex token**, only SHA-256 stored. Reload/lost response requires **Replace invitation**, no token recovery.
2. `/room-invite/<token>` uses validated BETTER_AUTH_URL and expires **14 days** after creation by DB time. Optional **Send invitation email** is unchecked on Create and requires **They asked me to send a Realti invitation**; send only during that creation action. Copy link works without invite mail. Later mail requires replacement, no recovery of a raw token.
3. Unauthenticated GET, HEAD and prefetch show only **Join your Realti workspace**, **Use the email address where you received this invitation**, and sign-in controls. No name, email (even masked), role, address, Step title/count or workspace identity in HTML, metadata or props. They consume nothing and send nothing. All unusable/unknown links show **This invitation is unavailable. Ask the household for a new invitation**; do not distinguish account existence or reveal revoked scope.
4. **Send sign-in code** sends only to stored recipient, never a submitted address. After verified matching-email sign-in show role, scope **type** (Plan financing checklist or one Deal), access explanation, **Join as <role>** / **Decline invitation**. Pending acceptance still exposes no Deal address/summary, Step, Document or counts; CORE resource access begins after enrollment. Wrong signed-in email: **This invitation is for another email address. Switch account to continue**, no target email/scope details. Sign out returns here.
5. **Join** rechecks live session and verified email, pending/expiry/revocation, buyer authority, current lifecycle, caps, membership compatibility and every selected Step under locks. Then consume the invitation once, call CORE's internal enrollment with this session user id, assign the confirmed Steps, bind light attachment shares, and write assignment events in **one transaction**. Never accept role, scope, inviter or target user id from the client as authority. A changed/deleted/completed/reassigned/archived Step or changed attachments rejects the whole acceptance with **The work changed. Ask the household to update the invitation**; create no Participant or partial assignments. Buyer replaces the invite after review. New documents are not silently shared after the original confirmation.
6. A retry by the same accepting account returns the original Participant only if still effective; it cannot restore assignments or grants. Another account, expired unaccepted invitation, removed Participant or replaced token grants nothing. Decline requires verified matching email and marks revoked; no account/Participant deletion. A forwarded or stolen link can at most request a bounded code to the original mailbox; it cannot change email/role/scope or join as its holder. Mailbox control is required even if a professional has an existing account.

**Revoke invitation** immediately ends pending acceptance/allowlist eligibility. **Resend / Replace invitation** revokes earlier pending email/scope rows and creates a fresh token/14 days after Step review. Accepted rows require explicit removal/reinvite. Show expiry/revocation to household only. Accept/revoke/remove serialize; removal also revokes pending same-email/scope replacements. Terminated Deals always deny acceptance, even if old code left a pending row. Closed Deals may invite for explicit post-closing work, without replaying mail/grants.

At contract creation, **Invite your Plan lender to this deal** requires buyer selection and fresh acceptance/new Participant. Plan access/grants remain separate until removed. A successive contract inherits no lender/light Participants, question text, assignments or grants.

### Limits and mail

Use new **room_limit_events**, not new values in CI's checked legacy limit table: UUID, scope (`invite_create`, `invite_mail`, `code_request`), subject key (buyer id or NOTIFY recipient HMAC), DB timestamp; index `(scope,subject_key,created_at)`. Advisory-lock/count/reserve atomically; never raw IP/email or logs. Request-driven indexed cleanup drops rows older than 24 hours; expiry governs eligibility even before cleanup. Deny with stable code/retry minutes; store failure fails closed, never blocks household completion. CI's existing auth limits still apply.

| Limit | Count and behavior |
| --- | --- |
| Active plus live pending professional slots | **2 per role per exact scope**; only lender in Plan scope, six professional capacities on a Deal including CORE agents (their existing cap stays). Replacement of a pending same-email/scope row uses its slot. Acceptance rechecks; a pending row is replaced by its Participant, not counted twice. |
| Creating/replacing ROOM invitations | **20 per buyer / rolling 24 hours across their Plans/Deals**, including revoked/replaced rows and copy-only invitations. No bulk import or automatic resend. |
| Optional invitation mail | **3 attempts per recipient / rolling 24 hours across ROOM scopes**, at least **60 seconds** between attempts for the same recipient; failed/uncertain attempts count. Each new invite has at most one provider attempt; retry requires explicit replacement. No background retry or auto-nag. |
| Code requests and verification | CI's shared **10 requests/hour/email**, **5 successful sign-in emails/hour/email**, **10 verification requests/10 minutes/email**, and three wrong guesses per code. Invitation entry, normal login, HTTP and server calls share them. Add a **60-second** recipient cooldown for ROOM code requests. Preserve CI's trusted-address HTTP limits; no caller-supplied forwarded-address bypass. |

All mail uses NOTIFY **RLT-55a** reservations/suppression/transport. Shared ceilings stay **100 attempts/rolling 24h, 3,000/rolling 31d**; ROOM uses auth/invite headroom, not NOTIFY's **60/1,800** envelope allowance. Its six-envelope recipient limit applies to subscriptions, not requested sign-in. No double reservations or live mail before all writers are metered/reconciled. Missing sender/key, suppression or quota: **Email is unavailable. Use the latest email or ask the household to coordinate outside Realti**. Links/household work remain usable; sign-in still needs working existing auth transport.

Invite subject: **You're invited to take part in Realti**. Body: **A household invited you to help with its home purchase. Taking part is free. Open your invitation and sign in with the email address that received it. This invitation expires in 14 days. If you weren't expecting it, ignore this email.** Include acceptance link only; no scope/person/role/Step/question/amount/file details, CC/BCC or tracking. Label provider acceptance honestly through NOTIFY. This narrow invitation mail exception does not subscribe pending recipients.

## Email-code entry and accounts

`lib/auth.ts` already configures Better Auth **1.7.7** emailOTP: hashed six-digit codes, **15 minutes**, **3 wrong attempts**, automatic signup, nextCookies and 30-day sessions (one-day update/fresh ages). Reuse `requestMagicLink` / `signInWithCode`, `lib/email/send-magic-link.ts`'s one email containing link/code, and `lib/sign-in-code.ts`; keep disabled password/email-change/OTP endpoints disabled. [Better Auth OTP docs](https://better-auth.com/docs/plugins/email-otp), checked **2026-11-12**, confirm OTP can register an account; these configured limits come from local code.

**Send sign-in code** uses existing delivery with safe same-origin invitation callback. Render **Email code** (`inputmode=numeric`, `autocomplete=one-time-code`), **Sign in**, **Send a new code**, **Switch account**. Preserve autofill/paste/leading zeroes. Invalid length costs no guess; exhausted/expired/used code: **That code is no longer valid. Request a new code**. Only newest delivered code works; failed/capped delivery preserves the previous code. Keep existing link alternative/its single-use token, CI rate feedback and separate explicit Join transaction.

Extend `allowlistBlocks` for live ROOM email-bound invitation scopes; recheck at request, delivery and first-account creation. Revoked/expired/terminated invitations cannot create a new account even with an earlier valid code. Existing-account authentication can still succeed after removal, with no room grant. Returning login lists accepted effective scopes; it never autoaccepts pending invites.

First verified code creates Better Auth's ordinary **user/session**, verified email and empty name (installed behavior), reused for future invitations. Authentication creates no password, search, membership or Participant; explicit Join follows. No account/profile setup or passkey required; omit room-entry passkey upsell, retain Account page.

New accounts admitted solely through ROOM get nullable server-only **`user.room_invite_only=true`** in Better Auth's creation hook; existing/ordinary accounts stay null. This non-client-writable/non-public flag gates Create search **and its direct action**: ordinary buyer signup eligibility, independent of invitation eligibility, is required. Normal separately authorized memberships/owned work remain. With no scopes show **No active invitations or assigned work · Ask the household for a new invitation**, Account and Sign out; do not delete the account.

One email on two Deals means one account, two explicit acceptances and independent Participants/grants. Another search's legitimate role is unaffected. Uncached session/scope checks and CORE invite epochs remain mandatory on every request.

## Professional screens, completion and uploads

`/room` lists **accepted scopes only**, never search/home DTOs. Cards show only authorized summaries; light roles without O get **Assigned work** and permitted DOCS links, no address/status/counts. Plan lender card: **Financing checklist**. One scope redirects directly; multiple scopes choose. `app/page.tsx` routes room-only accounts here and offers **Assigned work** alongside independently accessible searches for mixed accounts. No cross-client metrics, templates or paid dashboard.

Routes: `/room/plans/[planId]`, `/room/deals/[dealId]`, `/room/steps/[stepId]`; resolve owning search server-side through the guarded resource. Household keeps PLAN/DEAL URLs. DOCS keeps `/documents/[documentId]?searchId=...` with independent guards. NOTIFY may link Deal updates here; no `/s/*` permission change.

Phone order: scope/role, **Your steps** (title/status/owner/due state), permitted documents; lender adds read-only **Other financing steps** for F not O. Reuse PLAN order/completed groups, RULES source/as-of/warnings and DEAL scoped reader when available; until then CORE projections use PLAN components. No full calendar/hidden counts. Light roles have no People list. Missing files/sources use upstream Not on file/ask-provider copy; never infer a date or quote.

Every guide/estimate/AI view retains **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** RULES/PLAN own the source status, effective/verified/as-of distinctions and missing-data follow-up. States remain pack data; ROOM adds no state branch, property lookup or people-based inference.

**Start**, **Mark done**, **Reopen** use CORE/PLAN RLT-46, only O/actionable work for professionals. No Step editing or colleague completion; upload is optional. Household **Mark done myself** always uses PLAN's required note/actual actor, including before adoption: **Marked done by <member> for <role> · <time>**. No acceptance reopens completed work. PLAN context/archive/termination guards win.

### DOCS contribution extension

Extend DOCS prepare/complete only for effective professionals with an **assigned actionable same-scope Step**; F alone is insufficient. Keep all DOCS categories, PDF/size/page limits, unchecked underwriting/wire confirmation, quarantine/tokens/checks/reservations/dedupe/disposal/serving/off states. No alternate provider or upload protocol.

**Upload document to this step** shows **The household can see this document**, category/title/file and DOCS confirmation. Session is actual uploader. Intent records exact Step/Participant and assignment revision. Reauthorize at prepare, token issuance, verification and final publish; changed/removed/terminated assignment cannot publish. No overwrite/delete/edit of existing files, arbitrary vault upload or professional grant management.

Publish verified metadata and attach atomically. Light A binds current Participant under CORE. Agent/lender uploader S needs **buyer-recorded contribution authority** on that Participant, confirmed in invite/explicit **Allow uploads**: **They can upload to their assigned steps; the household and uploader can read those uploads**. Internal publish materializes only this new file's uploader S under that authority; professionals cannot issue grants. Existing Participants without authority ask household to upload. Partner can assign but cannot record that S authority. This narrow extension leaves ordinary attachment/grant rules unchanged.

DOCS dedupe grants/attaches nothing. If matched file is unreadable to uploader, return **The household already has this file. Ask them to attach or share it**, without id/title. Published-intent retries preserve attribution. Upload never completes work. Removal ends uploader access; household retains files. S survives reassignment until revoked; A follows CORE detach/reassignment union. Issued tokens may place quarantined bytes until expiry, but cannot publish after revocation.

### Phone and accessible names

Use existing `ground/surface/ink/muted/line/brand`/status tokens, fonts and controls; copy in `lib/copy/deal-room.ts`. One column at 320 CSS px/200% zoom, same desktop order; semantic headings/lists/time, text status, 44px controls, focus/reduced motion. Accessible names: **Email code**, **Join as inspector**, **Steps to assign when they join**, **Mark <step> done**, **Upload document to <step>**, **Question for your attorney**, **Answer**, **Record answer**. Keyboard dialogs trap/restore focus; Escape cancels. Errors focus summary/describe fields/preserve input; announce save outcomes. Loading/empty/expired/wrong-email/unassigned/removed/read-only/stale/quota/retry never falsely claim success.

## Ask your agent / Ask your attorney (RLT-65)

One composer replaces PLAN RLT-47's copy-only panel at PLAN Step/gap/agreement help, COST estimate/line help, DEAL date/clause review and DOCS clause/follow-up. Keep other-role missing-data copy without rerouting to agent/attorney. Agent is process; attorney is judgment about rights. Reviewed editable prompts, no new AI or Realti rights answer.

Only buyer/partner creates within persisted authorized context. Preview without a saved Step/context offers **Copy questions** / **Use this home to create a task**; no read writes. Terminated/archived context is read-only. Show role/scope/question/safe context/assignee and **Create task**. Help: **Visible to your household and the assigned professional. Do not paste private document text, bank details or underwriting information. Sources are linked separately.** No autoquoted text/figures/private facts, message or upload. Copy alone writes nothing.

### One Step, one question, referenced context

Create a manual CORE Step in the exact source Plan/nullable Deal: todo, no date/counting fields; title **Ask your agent/attorney**, neutral reason **Review this question with your <role>. Their answer will be recorded on this task**; domain general/title respectively. Manual source has null URL/quote with PLAN's missing-source label; context citations render separately. No origin or source-Step mutation. Household can date it through PLAN; an answer changes no fact/date/rule.

The extension holds bounded plain-text question (**1–2,000 characters**), requested role, revision, and **one** typed context:

| Context | Stored reference and read behavior |
| --- | --- |
| Step | Same-scope source Step id; optional pinned rule id/version from that Step. Resolve title, reason, source and as-of through current CORE/PLAN guards. No copied quote or full Step snapshot. |
| Clause | Same-scope Document id, immutable content hash, physical page and DOCS validated span/reading-item reference (or DEAL contract-item/version reference). No copied clause text, document title or explanation in generic Step text/events. Resolve through DOCS/DEAL with **all** input-Document guards for a multi-document reading; references grant no access. |
| Estimate | COST home/address-context key, input revision/hash and optional line UUID; Deal only when COST supplies that exact Deal adapter. No copied amount, label, raw intake or estimate snapshot. Household-only resolution, including after professional assignment. Changed inputs say **Estimate changed since this question was asked**; no silently substituted context. |

Validate same-scope references/revisions under Plan lock; reject self/cyclic question contexts. Never move null-Deal questions into Deals. Missing saved revision/source renders **Context: Not on file · Ask the household for the original**, not reconstructed amounts/quotes; deletion must succeed without deleting the question. Distinguish source/as-of from question creation dates.

### Assignment before and after joining

| Situation | Owner and behavior |
| --- | --- |
| Eligible active professional in exact scope | Composer selects a named person; with multiple candidates require explicit choice. Create confirms `owner_role=agent/attorney`, assigned session account and exact Participant (or current search membership for null-Deal agent). A same-email professional elsewhere is no candidate. |
| Professional absent, pending, removed or ineligible | `owner_role=buyer`, no assigned user; show **Your household will ask your <role> and record the answer**. Retain requested role separately. Partner can coordinate/complete; no email to a contact or pending invite. |
| Professional joins later | Buyer may have selected this unanswered Ask Step in that exact-scope invitation; acceptance then changes owner/assignment atomically. Otherwise offer household **Assign unanswered question**; joining alone never claims work. Already answered/done questions stay as they are. |
| Attorney question before contract | No Plan attorney membership is created. It stays household-coordinated; record an off-app answer. After contract, an explicit new Deal follow-up may reference the old task for household navigation only; do not move/copy its body, answer, grants or scope. |

Pre-contract agent needs active realtor membership; Deal agent/attorney needs exact Participant. Invite-selected unanswered household Ask work may change owner to requested role, never an ordinary Step's owner/domain. PLAN reassignment controls apply; changing requested role needs a new question. Removal clears unfinished assignment and returns unanswered work to buyer coordination; completed history stays.

### Answer and visibility

Payload is **household + current assigned professional**, requiring current Step access and Participant/membership binding. Other professionals get only CORE's neutral Step, no body/answer/context refs/question counts. Reassignment explicitly warns **This professional will see the question and any recorded answer**. Document sharing grants no payload; assignment grants no Document/estimate.

Reauthorize context on every read. Without all Document guards: **Source document unavailable · Ask the household to share it**, no ids/title/locator/quote/reading. Estimate: **The household's estimate is private. Ask the household what they want to discuss**, no line ids/values. DOCS sharing is separate under CORE; creating an Ask Step never autoattaches the source.

Assigned professional **Answer** (1–8,000 plain-text characters) / **Record answer** saves actual session/role/Participant/time/revision and completes the Step through PLAN atomically. Label **Answer from <name>, your <role> · Recorded <time>** and **This is your professional's answer, not advice from Realti**. No AI/Confirmed/licensure/privilege/legal-review badge. Preserve the surrounding guide/clause/estimate Principle 8 notice.

Household **Record an answer received outside Realti** records text, requested role and optional nonfuture received date; label **Answer reported by <member> from their <role> · Received <date or Not on file> · Recorded <time>**. Actual recorder/completion actor stays household; use PLAN's required professional-completion note. Generic **Mark done myself** needs no answer: **No answer recorded · Household marked this task done**. Professional Mark done offers answer or explicit done-without-answer, never fabricated advice.

One current answer, no chat. Correct via Reopen/Record replacement, retaining immutable prior responses under current guards; **Earlier answer** until replacement. Household may edit question before first answer; afterward freeze text and create a new question for new issues. Reopen clears completion, not evidence. No email replies, AI summary, forwarding or automatic updates of legal dates/COST/intake/rules; upstream confirmations remain required.

## People data and leaving

Identity is only normalized email, optional display name/company (≤200 characters each), role, scope/account and operational attribution. Buyer name/company says **Entered by the household** until optionally corrected by professional. No required profile setup or extra personal fields/enrichment. Existing auth session metadata stays; DOCS checked closing contacts remain household-only, not Participant profiles.

Household sees professional name/email/company/role/invite expiry/state. Family gets no ROOM records in old member lists. Agent/lender Deal People is names/roles only; light roles see self and CORE's minimal Step actor attribution, no contacts. Missing name uses **Your <role>**, not email fallback. Profile edits stay scope-local. No people fields in PROP, rule AI or telemetry.

Buyer **Remove professional** revokes exact Participant/grants/attachment bindings and pending replacements, clears unfinished assignments and invalidates upload publication/NOTIFY eligibility. Unanswered Ask work returns to household. Other scopes stay intact. Reinvite gets a new id and fresh grants; no unfinished assignment or Document share revives. Completed Step history follows CORE; question payload still requires its exact current Participant binding. Household retains actual attribution subject to TRUST erasure.

Close retains CORE-authorized reads/actionable post-closing work; show household **Review professional access**, no automatic erasure/offboarding. Terminate denies Step/answer/upload writes and pending acceptance/reminders but retains currently authorized history: **This deal ended · History only**. Light roles losing O lose Step/summary, while surviving S can still read that Document. Session expiry signs out, removal ends scope despite valid session. No retention/export/access-log/beta-readiness promise.

## Data, requests and additive rollout

CORE entities and PLAN events/mutation UUIDs remain authoritative. Add UUID/indexed-FK tables, checked text values, bounded strict JSON, UTC operations and original source-date precision. Immutable scope/user/role; no network/parser/mail under locks.

| Addition | Contract |
| --- | --- |
| `participants.plan_id` nullable; `deal_id` nullable | Exactly **one** is nonnull. Plan row: `plan_id` references Plan, `deal_id=null`, role lender only. Deal row: existing nonnull `deal_id`, `plan_id=null`, owning Plan derived from Deal. This preserves every existing row/old Deal INSERT without backfill. Add active unique `(plan_id,user_id) WHERE plan_id IS NOT NULL AND removed_at IS NULL`, Plan FK index; retain existing Deal active-user index. New Plan FK cascades; membership snapshot/epoch checks remain. |
| Participant profile | Nullable `display_name`, `company`, and name/company attestation actor/time fields (nullable user SET NULL), only bounded fields above. Email resolves through account for accepted Participants; pending recipient stays on invitation. No global professional table. |
| `room_invitations`, `room_invitation_steps` | Invitation id, **required owning `plan_id`**, nullable `deal_id` (must belong to Plan; null only lender), email, role, optional name/company, unique token hash, buyer FK SET NULL, expiry, nullable accepted/revoked times, accepted user/Participant FKs SET NULL and outcome code. Step join PK `(invitation_id,step_id)`, snapshot of assignment/status/origin/attachment revision evidence, no text/quotes; deletion invalidates acceptance rather than silently dropping selected work. Store ids in an immutable bounded selection manifest so removed joins remain detectable. At most 50. One pending `(Plan, exact nullable Deal, email)` via separate partial unique indexes for Plan/Deal; expiry is checked live and expired rows revoked before replacement under Plan lock (no time-dependent index predicate). |
| `user.room_invite_only` nullable | Server-controlled admission flag described above, null means preexisting ordinary behavior. No role/password/authentication override. |
| DOCS contribution additions | Nullable target Step/Participant/assignment-revision fields on `document_uploads`; nullable buyer contribution-authorizer FK SET NULL/time on Participant. New invite/explicit Allow uploads records that authority; old rows mean no agent/lender uploader S. Scope/removal/assignment guards remain mandatory; light A follows CORE. |
| `step_questions`, `step_question_answers` | Question Step PK/FK cascade, Plan/exact nullable Deal, requested role, bounded question/context, revision, current-answer FK SET NULL and nullable assignment Participant or legacy membership snapshot. Answers: UUID, question FK cascade, immutable text, actual author FK SET NULL, role/Participant snapshot SET NULL, `professional` or `household_reported`, optional received-on, server time. No extra status/due/owner/completion table; use Step. Previous answers stay guarded, not public event payloads. |

Invitation plan_id is always owning Plan; Participant's exclusive parent differs for old-writer compatibility. Plan S requires Plan lender + same null-Deal Document; Deal S requires exact Deal. Explicit discriminated checks everywhere (upload/question/NOTIFY too), never a null-equality or Plan-or-Deal grant union.

Existing CORE membership revocation currently reaches Participants through Deals. Extend its contained Plan-first trigger/reconciliation to direct Plan lenders as well, preserving the independent current-membership/invite-epoch fence, failure containment and legacy lock order. Guard and projection tests must deny an old Plan Participant after remove/reinvite even if trigger cleanup fails. Older readers must not encounter new null-Deal Participants: keep **`ROOM_PLAN_LENDERS_ENABLED` false** until owner deploys compatible readers/guards/reconcilers to both environments and drains older RLT-34 versions; no implicit enablement on merge. No backfill of Participant scope or new role values.

**`ROOM_INVITES_ENABLED` defaults false**: create/replace, new-invite signup exception and first enrollment remain off until owner deploys the admission/Create search guards and metering to **all** auth/signup writers, retires old deployments and drains requests. Existing sessions never bypass scope checks. Disabling invitations later stops new enrollment without deleting accepted participation or data. Keep compatible scope/admission readers during rollback.

Use CORE Plan→Deal→Participants→Steps/attachments order, then invitation rows; stable ids. Agent membership KEY SHARE precedes Plan. Revoke/remove/lifecycle/accept serialize and CAS revisions. Compose transaction-taking enrollment/events; PLAN mutation UUID dedupes writes. Lost raw token needs replacement, never plaintext storage.

PLAN question-created/assigned/answered/reopened events contain IDs only; no body/context/email/company in generic history. NOTIFY 55b/56 lifts its scope hold only for accepted effective ROOM participants with current access intervals and opt-in (default off). Pending remains ineligible. Existing permitted Step counts/dates only, no immediate question/answer mail, document/people/invite category or scheduler. Plan lenders never get Deal events; light roles need O; reauthorize at send.

Read installed **Next 16.4.6** fetching/mutation/handler/caching/after guides after npm ci. Dynamic private GET/prefetch is read-only; actions reauthorize/transact/revalidate. Request-local memoization only, no shared auth/data/cookie cache or after enrollment/mail queue. DOCS keeps its handlers. Token pages: no-referrer/no-store, generic metadata, no third-party embeds/analytics or raw-token error callbacks/logs. Extend CI's route-template sanitizer for room-invite and private canaries.

Generate/check SQL with **db:generate/db:check**; fresh/pre-change local fixtures, old writes/deletes and reviewed idempotent bounded apply script. Only new tables/nullable additions plus explicitly required relaxation of **CORE participants.deal_id NOT NULL**; no legacy role rewrite/destructive cleanup. Shared Neon has **no migrations table**: owner OK/applies only new SQL, never db:migrate/replay/startup/backfill/real-DB tests. Rebase metadata/custom trigger SQL. Owner deploys; merge deploys nothing. Rollback keeps data/compatible readers and disables new writes, never reinstates NOT NULL over Plan rows.

## Verification and PR plan

Implementation starts with observed failing `describe("docs/specs/deal-room.md", ...)` tests, then focused proof and no open /review issues. Synthetic people/questions/PDFs, fake clock/mail/DOCS, Vitest/PGlite, Playwright/axe; lock races use CI's disposable Postgres, never Neon. Typecheck/lint and applicable merged CI lanes; no live providers/deployed fixture endpoints. This docs PR changes only this file; do not wait for GitHub Actions billing.

Split RLT-63 only: additive authorization compatibility deserves review before invitation/UI adoption. Keep RLT-64 and RLT-65 one PR each; create a split tracker row after spec approval, without duplicating outcomes. PLAN splits are **RLT-45/45a generation, RLT-110/45b review, RLT-111/45c UI**, plus **RLT-44** intake/events and **RLT-46** completion. All rows require CORE **RLT-103/34a schema + RLT-34/34b commands/guards**. RULES **RLT-36/RLT-104** supplies data/evidence identity; consume **RLT-37** source metadata when present, never invoke ingestion. ROOM makes no new rule/calendar, depends on no live RULES/AI key and works with missing guidance as Not on file. RLT-38/39 schedules/providers are not ROOM prerequisites.

| PR / issue and dependencies | Changes | Failing test first; required proof | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-63a: Plan lender scope.** CORE above, PLAN 44/45a/RLT-110/46; RULES 36/104. | Exclusive Participant Plan/Deal scope, grant/assignment/read guards, revocation/epoch fences, transaction-taking enrollment, guarded new-scope flag. No invite UI yet. | `tests/room/scope.test.ts`: **“A Plan lender reads financing work without a Deal or search membership.”** Prove F ∪ O/read vs O/complete, Plan S, all cross-scope denials, unchanged Deal matrix, invalid null parents, old INSERTs and contained-trigger remove/reinvite races. | Nullable Participant expansion/indexes and custom trigger change; reviewed generated SQL/apply script. Owner OK/applies new SQL, deploys compatible readers everywhere/drains old before enabling Plan lender writes. No service/spend. |
| **RLT-63b: Lender invitations and rooms.** 63a; PLAN 44/45a/RLT-110/RLT-111/46; DOCS **RLT-60a/b**; NOTIFY **RLT-55a**; CI **RLT-30**. | Shared invitations/acceptance/code/admission, profiles, lender screens, assigned uploads, Deal reinvite. Light hooks stay closed until 64. | `tests/room/invitations.test.ts`: **“A forwarded link cannot enroll a different mailbox and acceptance commits one participant with the selected work.”** Signup/revocation, resend/single-use/caps, stale assignment/attachment, accept/remove races, mail-off and phone/code/axe/no-GET-writes. | Invitation/selection/room_limit_events tables; nullable profile/contribution/admission/DOCS intent fields. Owner OK/applies SQL, deploys/drains all auth/signup and scope writers before enabling ROOM; existing NOTIFY metering/sender gate remains. No account/purchase. |
| **RLT-64: Light roles.** 63b; CORE; PLAN 44/45a/RLT-110/RLT-111/46; DOCS **RLT-60a/b**; NOTIFY 55a for requested code/invite mail. | Role pickers, O-only room projections, participant-bound DOCS upload/attachment/read, removal and terminal states for title/attorney/inspector/insurance. | `tests/room/light-roles.test.ts`: **“An inspector signs in with a code, uploads to their Step and sees nothing from another Step or Deal.”** Parameterize all four roles; PDF verification/dedupe/stale-assignment/quarantine races, A ∪ S and detach/reinvite; household completion without adoption; same account/two scopes, hidden props/counts/people and phone/keyboard/axe. | No new DDL beyond 63b seams. Owner manually deploys; DOCS storage enablement and shared mail setup remain their existing gates. No fee or new service. |
| **RLT-65: Shared Ask task.** 64 for attorney surface, CORE, PLAN 44/45a/RLT-110/RLT-111/46; PLAN RLT-47 panel, COST RLT-48 and DEAL RLT-58/59 / DOCS RLT-62 entry points integrate as those ship. NOTIFY 55b/56 only for later subscribed counts/dates. | Manual Step question/answer extension, household fallback and explicit assignment, context adapters, honest answer/completion labels; replace all shipped Ask panels with the same composer. No immediate sender. | `tests/room/questions.test.ts`: **“A clause question reaches its assigned attorney without granting the clause or exposing its answer to another agent.”** Household fallback/pending/join/reassignment, estimate privacy, source removal/revision, multi-document intersection, plan attorney fallback, off-app attribution, done-without-answer/reopen/replacement, idempotency and terminal/race guards. UI tests each shipped entry point; missing upstream readers offer copy/manual context without inventing evidence. | New step_questions/step_question_answers; reviewed generated SQL/apply script. Owner OK/applies only new statements, manually deploys. No AI approval or mail subscription implied. |

63b/64 work with CORE Steps/PLAN components before DEAL timeline ships; later compose RLT-59's reader. RLT-65 must replace every shipped Ask panel; later COST/DEAL/DOCS PRs integrate the same adapter/test rather than another flow. Missing readers remain unavailable context. NOTIFY changes its existing scope intervals/projections, not a new scheduler.

Additional acceptance: no-account recipient with expired/revoked invitation cannot bypass allowlist via direct auth; invite-only account cannot call Create search; consumed code/link cannot resurrect scope; two accepts/revoke/terminate have one serialized outcome; stale attachment selection cannot disclose a new file; partner cannot authorize lender self-grants; professional byte upload cannot publish after removal; hidden-dedupe response contains no metadata; closed work keeps permitted completion and terminated work is immutable; sources/as-of/missing states and every role's serialized payload exclude private canaries; question answer is always attributed to an actual professional or household reporter, never Realti.

## Cost

**Default spend $0.** Existing auth/mail/DOCS limits and off states apply. [Resend pricing](https://resend.com/pricing.md), checked **2026-11-12**: Free **$0, 3,000/month, 100/day**, no authorized upgrade/overage/account. Model: six professionals × (one invite + two sign-ins) = **18 additional emails/household**, **180/ten households**, before resends/other mail. Existing headroom can cap visibly. DOCS capacity stays its policy; no ROOM AI/source/fee/statute/form assertion.

## Open questions for the owner

None. Identity stays name/email/company/role; no new paid service, personal-data category or public privacy/legal/retention promise. Existing NOTIFY/DOCS/TRUST setup and approvals remain theirs.
