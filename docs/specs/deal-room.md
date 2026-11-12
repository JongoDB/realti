# Deal room

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Product code follows approval. |
| **Spec path** | `docs/specs/deal-room.md` |
| **Tracking** | [RLT-13](https://linear.app/jongodb/issue/RLT-13), P2 ROOM; outcomes RLT-63, RLT-64 and RLT-65. |
| **Depends on** | [Vision](product-vision.md), Who is in a deal, ROOM and Principles 1, 3, 7–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [DOCS](documents.md), [DEAL](deal-timeline.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PA](state-pa.md), [PROP](property-facts.md), [CI](ci-hardening.md) and [sign-in](sign-in-and-account.md). |
| **Amends** | CORE and DOCS gain Plan lender grants and assigned light-role uploads. COST gains scoped pre-contract lender access, with estimates still private. PLAN gains the shared composer and fixed Ask completion notes. NOTIFY gains accepted ROOM recipient scopes. The passage-by-passage changes below are authoritative. |

## Problem and decisions

Professionals need scoped work from pre-approval through closing. Questions about judgment need human answers distinct from Realti explanations.

Here, **household** means the buyer and partner. Family and friends retain their existing search permissions but receive no ROOM access.

Decisions made in this spec:

| Decision | One-line reason |
| --- | --- |
| Separate pending invitations from account-bound Participants. | A recipient address or bearer link is not enrollment authority. |
| A pre-contract lender joins one Plan; each Deal requires fresh acceptance. | Pre-approval needs no manufactured Deal or search membership. |
| Permit scoped Plan lender reads and personal assignment before contract. | The pre-approval participant needs actionable work without a Deal. |
| Preserve CORE's lender and light-role matrix outside the amendments below. | Professional participation must not expose the household workspace. |
| The buyer confirms scope, work and attachment sharing before inviting. | Joining must not claim work or silently share a new file. |
| Invitation email is optional and requires the buyer's recipient-request attestation. | Resend forbids unsolicited mail; copying a link needs no invitation email. |
| Show the inviter after verified sign-in, and the Deal address only when work is selected. | The intended professional needs client identity without exceeding the invitation's work scope. |
| Reuse Better Auth codes and ordinary accounts without a setup form. | The account rule can hold without passwords or a second identity system. |
| Use a stored opaque return reference for sign-in callbacks. | The raw invitation token must not enter callback queries. |
| Keep admission metadata server-controlled and check buyer eligibility live. | An invitation must not bypass signup policy or require a LAUNCH backfill. |
| Reject incompatible household members at Create and Join. | Their existing role must not combine with professional access. |
| Require explicit replacement and show any selected reassignment. | The buyer must see changes to pending work. |
| Record the accepting professional as actor and buyer as authorizer. | Acceptance and invitation approval are different actions. |
| Put Plan grant controls and recipient eligibility in the adopting ROOM PR. | Both permissions need an implemented control and tested delivery path. |
| Limit professional uploads to light roles. | RLT-64 requires them; the household can upload lender and agent documents. |
| Reserve a smaller upload allowance for each light Participant. | One professional must not consume the household's whole DOCS allocation. |
| Cap all light-role uploads per Plan at 64 MiB and 40 records combined. | Multiple professionals must leave storage and record capacity for household uploads. |
| An Ask Step is a Step with a `step_questions` row. | Generated gap work must retain its owner, origin and independent completion. |
| Give Ask Steps a household-question source label. | Their source is the household's question, not missing legal guidance. |
| Store answers only in `step_question_answers`; use fixed completion notes. | PLAN completion history has a wider audience than question content. |
| Return no identity for an upload duplicate hidden from the uploader. | Deduplication must not reveal an otherwise inaccessible Document. |
| Reuse existing PLAN event types and NOTIFY delivery. | ROOM needs neither an event-type migration nor another mail scheduler. |
| Plan lenders and light roles receive only their own Step reminders in 1.0, not weekly digests. | The digest summarizes household-wide activity they cannot see. |
| Extend exact trigger-definition checks and retain CORE's emergency rollback. | The function replacement must not weaken the existing apply safeguards. |
| Closing retains post-closing work; termination freezes history. | CORE's lifecycle remains authoritative without a new retention promise. |

Participation is **free for every professional, forever**. Only the buyer invites and removes participants. Both household roles assign and complete Steps. No payment, referral or adoption gate is added. TRUST RLT-15 retains access logs, export, retention and erasure.

## Amendments and existing interfaces

Only these passages change; other upstream permissions remain.

| Upstream passage | Exact ROOM amendment |
| --- | --- |
| [CORE matrix](deal-model.md#authorization-matrix), Document creation, attachment and grant rows | Light roles create and attach a new Document only through an assigned Step upload. They cannot edit existing metadata, detach, remove or issue grants. Explicit grants remain buyer-only. |
| [CORE pre-contract read matrix](deal-model.md#authorization-matrix), [Plan Step assignment](deal-model.md#ownership-and-leaving) and [PLAN's pre-contract role-owned work](plan.md#rows-sources-and-order) | A Plan lender can read null-Deal Steps F ∪ O and be personally assigned null-Deal work in that Plan. Other Plan access remains denied. Light roles still need a Deal for personal assignment. |
| [CORE data model](deal-model.md#data-model-rlt-34), Participant and document_grants | Add exclusive Plan or Deal scope. Plan lenders may receive grants to same-Plan null-Deal Documents. Deal grants still require the exact Deal. |
| [DOCS upload](documents.md#upload-and-refusal-rlt-60), professional read-only rule, and [duplicate response](documents.md#content-checks-and-duplicates) | Permit only the assigned light-role uploads below. Agents and lenders still ask the household to upload. DOCS' Already on file response may return an existing id only when the uploader can read it; a hidden match returns no id or title. |
| [DOCS visibility](documents.md#vault-visibility-and-notifications), exact-Deal lender row | Add Plan Documents explicitly granted to that Plan lender. Existing agent and Deal lender scope stays unchanged. |
| [COST visibility](cash-to-close.md#visibility-and-deletion), pre-contract lender exclusion | Allow scoped financing or personally assigned Plan Steps and granted Plan Documents. Estimates and raw money inputs remain household-only. |
| [PLAN completion](plan.md#completion-and-collaboration-rlt-46), buyer-agreement panel, [manual source label](plan.md#rows-sources-and-order) and [CORE manual sources](deal-model.md#sources-and-deadline-derivation) | Add the shared composer and fixed completion notes for Steps with step_questions. For those Ask Steps only, replace Source: Not on file · Ask your agent or attorney with **Source: Household question · Created <date>**. Other professional Steps keep PLAN’s household note and existing source labels. |
| [NOTIFY eligibility](notifications.md#reminder-eligibility-and-recipients-rlt-55), professional hold, and [weekly digest](notifications.md#weekly-digest-and-whats-new-rlt-56) | RLT-63b enables accepted Plan lenders; RLT-64 enables accepted light roles. Only assigned Step reminders are available after personal opt-in. These ROOM scopes are excluded from weekly digests in 1.0. Pending invitations remain ineligible. |

Reuse CORE’s guards, role adapter, locks and invite epochs. Extract a transaction-taking `enrollFromVerifiedInvite` primitive so enrollment and invitation consumption are atomic. Never expose enrollment by arbitrary account id.

DOCS owns uploads, verified bytes, hash-bound page reads, sharing and reference-aware disposal. DEAL owns timeline readers. PLAN owns Steps, origins, dates and completion. RULES’ public ingestion accepts neither questions nor private files. ROOM reuses these interfaces.

## Scope and visibility

`F` means a Step whose stored domain is `financing`. `O` means personal assignment to an effective professional in the exact scope. `S` means an explicit Document grant to that Participant. `A` means CORE's valid light-role attachment share bound to the Participant id. Role ownership alone grants no access.

| Viewer | Read scope and actions |
| --- | --- |
| Buyer and partner | CORE household access applies. Both manage Steps and complete professional work. Only the buyer manages invitations, removes participants, issues explicit grants and removes Documents. |
| Agent | Existing search access remains. An agent needs an exact Deal Participant for Deal Steps and `S` for Deal Documents. They complete only `O`. Household notes, draft offers, unshared options and COST estimates stay private. |
| Deal lender | CORE exactly: Deal id, status and address; participant names and roles; Steps `F ∪ O`; Documents `S`. Only `O` permits completion. No full Plan, other homes, votes, comments, notes, offers, raw facts or COST values. |
| Plan lender | Only null-Deal Steps `F ∪ O` in that Plan and Plan Documents with `S`. Only `O` permits completion. The header is **Financing checklist · Before contract**. There is no Deal, address preview, search name, people list, full Plan, raw intake, estimate or other money access. |
| Title company, attorney, inspector and insurance agent | One exact Deal Participant reads `O` Steps and permitted sources. Deal id, status and address are available only while an accessible Step exists. Documents require `A ∪ S`. A separate grant can permit a Document without permitting a Step or summary. There is no participant list. |
| Family, anonymous, removed or outside this scope | No ROOM data or counts. Existing home and PROP permissions grant no Plan, Deal, question or Document access. |

Guard rows, counts, props, history, sources and direct requests. Preserve CORE’s unauthenticated, not_found and forbidden distinctions. A visible Step grants no source Document. Its neutral text must contain no private clause or estimate value.

Keep distinct title, attorney, inspector and insurance roles, with no Plan light role. One active professional capacity is allowed per account per exact scope. User, role and scope are immutable; removal and fresh acceptance change capacity. One account can have independent Participants on several scopes.

Active buyer, partner, family or search-agent membership in the owning search excludes ROOM lender and light-role invitations. Agent Deal enrollment still requires realtor membership. No new role enters legacy memberships or invitations. Plan lender guards never authorize `/s/*`; PLAN’s context and origin restrictions still apply.

## Buyer invitations

PLAN shows **People in this deal**, or **People helping with your Plan** before contract. Buyer **Invite a professional** collects Email, optional Name and Company, role and scope. Before contract only **Lender · Financing checklist** is available. Deal choices show snapshot address and status. Partners see state and assignment controls only.

Agents retain legacy realtor invitations and separate buyer enrollment into existing Deals. ROOM adds no agent invitation row or inferred historical access.

### Work selection and creation

**Steps to assign when they join** accepts at most 50 same-scope actionable unfinished Steps with matching owner_role. An unanswered household-owned Ask Step requesting that role is the only owner exception. Gap and generic Ask follow-up Steps from PLAN, DEAL and DOCS are never invitation candidates, and ROOM never re-owns them.

An Ask Step with any recorded answer is not an invitation candidate, even after reopening. Reassign that work explicitly after the professional joins, with the payload-sharing notice below.

An eligible Step may be unassigned or assigned to another person in that role. Show any reassignment before Create. Pending invitations reserve no work. Acceptance rechecks the saved assignment and attachment evidence.

Zero selection is allowed: lenders can read F, while light roles see **No steps assigned** and only separately granted Documents. Invitation alone shares no Document.

Before **Create invitation**, show access, work and **Taking part is free**. Light attachments show **Shared with <name or role> because it's attached to their step**. Lender attachments confer no grant.

Trim and lowercase validated email without changing aliases. Check only the household’s authorized roster. Active buyer, partner, family or search-agent email shows **Already in this household**. An active professional in this scope shows **Already taking part**. Create nothing and perform no general account lookup.

Create with a live same-email, same-scope invitation errors: **An invitation is already pending. Replace it to change the work or send it again**. Explicit **Replace invitation** reviews work, revokes its predecessor and creates a row atomically. Revoke expired predecessors under the Plan lock.

Use **32 random bytes encoded as hex**, storing only SHA-256. Link `/room-invite/<token>` uses validated BETTER_AUTH_URL and expires in **14 days** by database time. Show **Copy invitation link** once, beside **Invitation email: <normalized address>**. Lost responses and reloads require replacement; no token recovery exists.

### Optional email and delivery

Copy link is default. Unchecked **Send invitation email** requires **They asked me to send a Realti invitation**. Store actor, time and copy version. Send only during Create; later sending requires replacement.

[Resend’s policy](https://resend.com/legal/acceptable-use), checked **2026-11-12**, forbids unsolicited mail and requires recipient opt-in. This applies to ROOM; legacy search invitations in `lib/invites.ts` are unchanged.

Subject: **You're invited to take part in Realti**. Body:

> A household invited you to help with its home purchase. Taking part is free. Open your invitation and sign in with the email address the household entered for you. This invitation expires in 14 days. If you weren't expecting it, ignore this email.

Include only the link, with no person, scope, role, work, question, amount or file details. No CC, BCC or tracking. **Sent to email provider** is not delivery proof. Pending recipients gain no subscription.

### Sign-in preview and Join

Unauthenticated GET, HEAD and prefetch are inert and expose no recipient, inviter, scope, role, property, work or counts in any payload. Show **Join the household in Realti** and **Send sign-in code**. Unusable links show **This invitation is unavailable. Ask the household for a new invitation**.

**Send sign-in code** targets only the stored recipient. After success say **We sent a code to the email address the household entered for you.** Failed or capped delivery never claims a send. This copy works for a link received by text.

Matching verified sign-in reveals the inviting buyer’s display name, role, access explanation and scope type. Show the Deal address only when the invitation selects work. An invitation with no selected Steps shows no address. Missing name is **The household’s buyer**, never email. This narrow invitation preview exposes no Step, Document or count.

Offer **Join as <role>** and **Decline invitation**. Wrong email shows **This invitation is for another email address. Switch account to continue**, without recipient or scope details. Sign out returns here.

Join rechecks verified session, pending state, buyer authority, lifecycle, caps, compatibility and selected work under locks. Consume the invitation, enroll the accepting account, assign confirmed work and bind light shares in one transaction. Client user, role, scope and inviter fields are never authority.

The assignment event records the accepting professional as actor and the inviting buyer as authorizedByUserId. Do not attribute acceptance to a buyer click.

Changed, completed, removed, reassigned or archived work, or changed attachments, rejects the whole acceptance: **The work changed. Ask the household to update the invitation**. Create no Participant or partial assignment. New attachments cannot be shared without renewed buyer confirmation.

A membership conflict appearing after Create maps CORE validation to **You're already in this household. Ask the buyer to manage your existing role**. Create no professional access and reveal no general account-existence information.

Same-account retry returns only the original still-effective Participant and restores no work or grant. Other accounts and replaced tokens cannot enroll. Decline requires matching verified email and a pending row; it revokes only that invitation.

Forwarding permits at most a bounded code request to the original mailbox. It cannot change email, role or scope or enroll a holder without verified mailbox control.

### Revocation and successive contracts

**Revoke invitation** ends pending acceptance and signup eligibility, not accepted participation. Replacement requires fresh review and starts a new 14 days. An accepted invitation requires removal and fresh invitation.

Acceptance, revocation and removal serialize under the same locks. Removal also cancels pending replacements in that scope. Termination always denies acceptance, even with a stale pending row. Closed Deals may invite for post-closing work without replaying grants or notifications.

**Invite your Plan lender to this deal** creates a separate invitation requiring fresh acceptance and Participant id. Plan grants remain Plan-only. Successive contracts inherit no lender, light role, work, question text or grants.

## Email-code authentication and accounts

Reuse Better Auth **1.7.7**, requestMagicLink, signInWithCode and the existing combined link-and-code email. Local configuration uses hashed **six-digit codes**, **15-minute expiry**, **three wrong guesses** and 30-day sessions with one-day update and fresh ages. Keep disabled endpoints disabled. [OTP docs](https://better-auth.com/docs/plugins/email-otp) support verified automatic signup; local code supplies these limits.

Use **Email code** with inputmode=numeric and autocomplete=one-time-code; **Sign in**, **Send a new code** and **Switch account** follow. Preserve paste, autofill and leading zeroes. Invalid length costs no guess. Used or exhausted codes say **That code is no longer valid. Request a new code**. Only the latest delivered code works; failed sends preserve the prior one. Magic links retain their own single-use token. Sign-in alone never accepts an invitation.

### Safe return reference

No raw room token enters callbackURL, errors or queries. After request limits pass, create a random 32-byte return reference before auth. room_sign_in_returns stores only its hash, invitation id and 15-minute expiry. Use same-origin `/room/return/<reference>`; store no raw room token.

Return resolves only for the matching verified session. GET, HEAD and prefetch consume nothing. Join POST consumes reference and invitation together. Direct signed-in invitation entry calls the same command. Retries use the recorded mutation result; reference replay cannot enroll. Expiry says **Return link expired. Open your invitation again**, leaving the 14-day invitation unchanged.

Codes resume through that same reference. It grants navigation, never authentication or scope. Scanners and unrelated sessions cannot preview or consume it. Both entry pages use generic metadata, no-referrer and private no-store responses.

### Signup admission

Extend allowlistBlocks for live email-bound ROOM scopes. Recheck at request, delivery and first-account creation. Revoked, expired or terminated scope cannot create an account with an earlier code. Existing accounts may authenticate after removal but gain no scope.

Keep requestMagicLink’s no_access versus check_email behavior. As with legacy invitations, it can disclose pending invitation eligibility for an address. Record this known limit; ROOM fixes recipients server-side and adds no lookup endpoint.

First verification creates ordinary Better Auth user and session records with verified email and empty name. It creates no password, search, membership or Participant. No setup form or passkey is required. Omit the room-entry upsell; retain Account.

Set nullable user.room_invite_only only for first signup admitted solely by ROOM. Configure `user.additionalFields.roomInviteOnly` as `{type:"boolean", required:false, input:false, returned:false}` and set it in databaseHooks.user.create.before. Existing and ordinary accounts stay null. Installed signInEmailOTP forwards extra body fields to creation, making input:false essential.

While true, Create search and its direct action evaluate ordinary signup eligibility **live**, ignoring existing-account and invite exceptions. Use the current allowlist or LAUNCH open policy. Retiring the allowlist needs no data change. Independently authorized memberships and owned work remain.

One mailbox uses one account and separate acceptance per scope. Returning login lists effective accepted scopes only. With none, show **No active invitations or assigned work · Ask the household for a new invitation**, Account and Sign out. Keep the account and authoritative session, scope and invite-epoch checks.

## Limits and notifications

Use shared persisted room_limit_events with UUID, checked scope, subject and DB time; index scope, subject and time. Scopes are invite_create, invite_mail and code_request. Advisory-lock, count and reserve atomically. Cleanup removes events older than 24 hours; expired rows never affect eligibility.

Create keys use buyer id; invite mail uses NOTIFY recipient HMAC. Code cooldown uses an **AUTH_SECRET-derived HMAC**, domain **room-code-request:v1**, over normalized email. It requires no MAIL_HASH_KEY. Store no raw email or IP. Existing CI auth budgets remain authoritative.

| Limit | Contract |
| --- | --- |
| Professional slots | At most two active Participants plus live pending invitations per role and exact scope. Only lender is permitted in Plan scope. Existing agent caps remain. A replacement uses its predecessor's slot. Acceptance replaces its pending slot rather than counting twice. |
| Create or replace | Twenty admitted actions per buyer across all scopes in a rolling 24 hours. Count revoked, replaced and copy-only invitations. No bulk import or automatic resend. |
| Invitation email | Three provider attempts per recipient across ROOM scopes in a rolling 24 hours, at least 60 seconds apart. Failed and uncertain attempts count. Each invitation has at most one attempt; another requires explicit replacement. |
| Authentication | Preserve CI's ten requests per hour per email, five successful sign-in emails per hour, ten verification requests per ten minutes and three wrong guesses per code. Add the 60-second ROOM code-request cooldown per recipient. All entry points share the auth budgets. |

Keep CI trusted-address HTTP protection. Return stable limit codes and retry minutes; storage failure fails closed without memory fallback. Household completion stays available.

All sends use NOTIFY RLT-55a reservation and suppression: **100 attempts per rolling 24 hours**, **3,000 per rolling 31 days**. ROOM uses auth and invite headroom, outside NOTIFY’s **60 envelopes per rolling 24 hours and 1,800 per rolling 31 days**. Its **six envelopes per recipient per rolling 24 hours** applies to subscriptions, not authentication. Reserve each attempt once; meter every writer before enabling live mail.

Code limiting needs no NOTIFY key; live mail still needs the existing configured transport and shared metering. Unavailable, suppressed or capped delivery says **Email is unavailable. Use the latest email or ask the household to coordinate outside Realti**. Copy links and household work remain; sign-in needs working auth transport.

### Ownership of reminder eligibility

RLT-63b integrates Plan lenders into NOTIFY’s assignee resolver and baseline. RLT-64 integrates light roles. Both own queue-time and pre-attempt checks and tests, not an unnamed follow-up.

Only personal assignment selects a professional recipient. F is insufficient; light roles receive no colleague count, and Plan lenders receive no Deal event. Baselines retain Participant id and assignment interval. Removal and reassignment invalidate unsent work.

Preferences default off and require personal opt-in. Pending invites remain ineligible. Unassigned work still uses NOTIFY’s buyer coordinator rule. No immediate question, answer, Document or people email is added. Existing Step counts and dates contain no private question text.

Accepted Plan lenders and light roles receive only reminders for their own Steps in 1.0. Exclude their ROOM scopes from RLT-56 weekly digest selection and hide digest opt-in for that participation, even if an older preference row has digest enabled. Independently authorized household or search-agent participation retains its own NOTIFY policy. RLT-63b and RLT-64 own this exclusion alongside reminder eligibility.

## Screens and Plan lender sharing

`/room` lists accepted scopes, never home or search DTOs. One scope opens directly; otherwise choose. Plan card: **Financing checklist**. Deal summaries follow CORE. A light role without O sees **Assigned work** and granted DOCS links, without address, status or hidden counts.

Root routes room-only users here; mixed accounts get **Assigned work** beside authorized searches. No paid dashboard, templates or cross-client totals.

Use `/room/plans/[planId]`, `/room/deals/[dealId]` and `/room/steps/[stepId]`. Resolve owning search server-side. Household stays in PLAN and DEAL; DOCS keeps guarded `/documents/[documentId]?searchId=...`. NOTIFY may link here without extending `/s/*`.

Phone order is scope and role, **Your steps**, then permitted Documents. Rows show title, status, owner and due state. Lenders add read-only **Other financing steps** for F outside O. Reuse PLAN order and sources; compose DEAL’s reader when present. Hide unrelated counts, full calendar and light-role People lists.

RLT-63b adds buyer-only **Share with Plan lender** on a Plan Document in the DOCS vault. Select an active same-Plan lender and confirm **Share <document title> with <name>, lender for this Plan** to issue S. **Stop sharing with <name>** revokes it. Show state to household; partners cannot grant. Deal sharing stays separate and lenders get no vault control.

Preserve upstream source, effective, verified and as-of dates, plus Not on file follow-up. Every guide, estimate and AI view retains **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Add no state branch, lookup or people inference.

Reuse existing color, typography and control tokens; copy lives in `lib/copy/deal-room.ts`. One column wraps at 320 CSS px and 200% zoom. Keep semantic lists, full dates, text status, 44px targets, focus and reduced motion. Keyboard dialogs trap and restore focus; Escape cancels. Errors focus the summary and retain input; announce outcomes.

Names include **Email code**, **Join as inspector**, **Steps to assign when they join**, **Mark <step> done**, **Upload document to <step>**, **Question for your attorney**, **Answer** and **Record answer**. Loading, empty, expired, wrong-email, unassigned, removed, read-only, stale, quota and retry states must be distinct.

## Completing work and light-role uploads

Professionals start, complete and reopen only their assigned actionable work through CORE and PLAN RLT-46. They cannot edit Step content or complete colleagues’ work. F is not completion authority; Documents are optional.

Household completion needs no adoption. Non-Ask professional work keeps PLAN’s required note and actual actor: **Marked done by <member> for <role> · <time>**. Acceptance reopens nothing; context, archive and termination guards remain.

### Contribution protocol

Only effective light-role Deal Participants upload to personally assigned actionable Steps in that Deal. Agents and lenders ask household to upload. Add no contribution authority or professional grant shortcut.

Keep DOCS categories, PDF checks, quarantine, tokens, reservations, dedupe and reference-aware disposal. All household and global caps still apply; add no provider or protocol.

Per Participant, allow **ten available or outstanding Documents**, **32 MiB of distinct objects** including quarantine and pending disposal, and **five intents per rolling 24 hours**. Reserve atomically with DOCS household limits. Retained files count after detachment or removal; release only on confirmed disposal. This fits inside the 128 MiB Plan cap and bounds concurrent abuse.

Across all light Participants and Deals in one Plan, cap combined usage at **64 MiB and 40 available or outstanding Document records**. Include removed Participants and count retained, quarantined and disposal-pending usage by the same rules. Reserve the aggregate together with Participant and DOCS limits. This leaves at least 64 MiB and 60 record slots of DOCS' Plan capacity protected from professional uploads; all other DOCS limits still apply to the household.

Show **The household can see this document** and require an unchecked confirmation:

> I checked the whole file. This is a deal document. It contains no household bank statements, pay stubs, tax returns, other lender underwriting paperwork, or wire instructions. Underwriting paperwork belongs in the household's lender portal.

Keep association-financials exceptions and screening. Underwriting refusal: **Realti doesn't keep household underwriting paperwork. Ask the household to use its lender's secure portal.** Participant limit: **Your upload limit for this deal has been reached. Ask the household to add the document**. Combined light-role limit: **Professional uploads have reached this Plan's shared limit. Ask the household to add the document**. Distinguish DOCS household-cap errors. Household uploads may use the remaining Plan capacity, including its protected share.

Intent binds Step, Participant and assignment revision, with actual session uploader. Reauthorize at prepare, issuance, verification and publish. Changed assignment, removal or termination denies publication. No arbitrary vault upload, overwrite, edit, detach or remove action is added.

Publish metadata and attachment atomically. Set uploaded_by_user_id to actual professional and shared_with_participant_id to that light Participant with CORE’s notice. Create A, **no document_grants row**. Separate buyer grants record the actual buyer in document_grants.granted_by_user_id, never the uploader.

Dedupe changes no grant or attachment. Hidden match: **The household already has this file. Ask them to attach or share it**, without id or title. Retry reauthorizes and preserves attribution. Upload completes no Step. Revoked tokens may place quarantined bytes until expiry but cannot publish. Household retains files; A ends under CORE unless another A or S survives.

## Ask your agent and Ask your attorney

An **Ask Step** has a step_questions row. PLAN gaps and DEAL or DOCS generic Ask follow-ups are not Ask Steps by copy alone. ROOM cannot select those source Steps in invitations, re-own or convert them. The composer creates separate work referencing them; its answer never completes the source.

The shared composer appears in PLAN details, gaps and agreement help; COST estimate help; DEAL date and clause review; and DOCS clause follow-up. Process questions go to the agent. Questions about rights go to the attorney. Preserve other-role follow-ups. Prompts are reviewed and editable, with no new AI or Realti advice.

Only household creates from persisted authorized context. Preview offers **Copy questions** or **Use this home to create a task**, without writing on read. Archived and terminated sources stay read-only. Show role, scope, question, safe context and assignee before **Create task**.

Help: **Visible to your household and the assigned professional. Do not paste private document text, bank details or underwriting information. Sources are linked separately.** Copy alone writes nothing. Auto-insert no private text, figures or facts.

### Step and context

Create a manual Step in the source Plan and exact nullable Deal: todo, no date or counting fields, no generated origin. Title is **Ask your agent** or **Ask your attorney**; domain is general or title. Reason: **Review this question with your <role>. Their answer will be recorded on this task**.

Use source_kind manual with null URL and quote. Fixed label: **Source: Household question · Created <date>**. Suppress PLAN’s recursive missing-source Ask prompt. Resolve context citations separately. Date edits use PLAN; answers establish no fact, deadline or rule correction.

`step_questions` stores plain-text question text of **1–2,000 characters**, requested role, revision and one typed context:

| Context | Reference and read behavior |
| --- | --- |
| Step | Same-scope source Step id and optional pinned rule id and version. Resolve title, reason, citations and as-of through current guards. Store no copied Step or quote. |
| Clause | Store a same-scope Document reference with DOCS citation fields documentId, sha256, pageNumber, startOffset and endOffset. For an AI reading, also store its document_readings id. A DEAL item and version may instead reference its confirmed clause evidence. Resolve through the merged readers and require every input Document guard. Copy no clause into general Step text. |
| Estimate | COST home and address-context key, revision, hash and optional line UUID. Deal scope requires a matching COST adapter. Household-only resolution; no stored amount, label, intake or estimate snapshot. |

Validate scope and revision under Plan lock; reject self-reference and cycles. Source deletion cannot delete the question or be blocked by it. Missing revision: **Context: Not on file · Ask the household for the original**. Changed estimate: **Estimate changed since this question was asked**. Reconstruct nothing; retain source dates and immutable question scope.

### Assignment

| Situation | Owner and behavior |
| --- | --- |
| Eligible professional | Explicitly select a same-scope person. Assign requested owner role and the selected professional’s account, bound to Participant or null-Deal agent membership. |
| No eligible professional, including pending | Buyer-owned and unassigned. Retain requested role. **Your household will ask your <role> and record the answer**. Partner can coordinate; no contact email. |
| Joins later | Assign only unanswered Ask work the buyer selected for that invitation. Otherwise household chooses **Assign unanswered question**. Answered or done work stays unchanged. |
| Pre-contract attorney | Household coordinates outside Realti; no Plan attorney is created. A Deal follow-up is a new question. The old household navigation link copies no body, answer or grants. |

Pre-contract agent requires active realtor membership; Deal agent and attorney require exact Participant. Only the unanswered Ask exception changes owner on acceptance. Requested-role change needs a new question. PLAN reassignment updates the private binding atomically; removal returns unfinished unanswered work to household.

### Payload and source access

Payload audience is household plus current assigned professional with Step access and matching binding. Other agents get only CORE’s neutral Step, no body, answer, context or private counts. Document grants and question assignment never confer each other’s access.

Reassignment warns **This professional will see the question and any recorded answer**. Recheck sources every read. Missing Document access hides its identity and content: **Source document unavailable · Ask the household to share it**. Estimate remains **The household's estimate is private. Ask the household what they want to discuss**. Autoattach no source; DOCS sharing stays separate.

### Answers, fixed notes and reopening

Assigned professional **Record answer** saves 1–8,000 plain-text characters only in step_question_answers, with actual author, role, Participant, time and revision. Complete the Step atomically. Private label: **Answer from <name>, your <role> · Recorded <time>**, and **This is your professional's answer, not advice from Realti**. Keep surrounding notices; add no verification or privilege badge.

Household **Record an answer received outside Realti** saves text, requested role and optional nonfuture received date. Label **Answer reported by <member> from their <role> · Received <date or Not on file> · Recorded <time>**. Attribute recording and completion to the actual household member.

Every Ask Step, including buyer-owned work, overrides PLAN’s note requirement. Generate **Answer recorded by the household** or **Answer recorded by <role>** on answer completion. Accept no free-text completion note through any entry point; reject without echo. Answer text stays out of steps.reason, plan_events and completion notes.

Mark done without an answer writes fixed **No answer recorded**. The private view attributes completion honestly, for example **No answer recorded · Household marked this task done**. Non-Ask professional work retains PLAN’s free-text note requirement.

Keep one current answer, not a thread. Household can edit the question before its first answer. Afterward freeze it; a new issue requires new work.

Reopen clears completion and current_answer_id but retains immutable answers. While open, show **Earlier answer · Task reopened; no current answer recorded**. Replacement sets current_answer_id and completes again. Done without replacement leaves that id null and the old answer historical. Reopening an unanswered task creates no response. Apply current guards to all history.

No response editing, inbound-email answers, forwarding or AI summary. Answers update no dates, COST, intake or shared rules; upstream confirmation remains required.

## People and leaving

Identity is normalized email, optional name and company up to 200 characters each, and role. Household entries say **Entered by the household** until optionally corrected by professional. No setup or extra personal fields are added. Auth session metadata stays unchanged; DOCS closing contacts remain household-only.

Household sees identity and invitation state. Family gets no ROOM member-list rows. Deal agent and lender see names and roles only. Light roles see self and minimal Step attribution. Missing limited-view name is **Your <role>**, not email. Profile edits stay scope-local; no people data enters PROP, rule AI or telemetry.

**Remove professional** revokes exact Participant access, grants, attachment shares and pending replacements. Clear unfinished assignments and invalidate upload publication and unsent mail. Other scopes stay intact. Reinvite creates new identity and grants, never reviving old work or shares. Preserve actual history under CORE and TRUST; private questions need current binding.

Close retains authorized post-closing work. Terminate makes work historical and denies mutations, pending acceptance and reminders: **This deal ended · History only**. Offer household **Review professional access** after both. Neither operation erases data or automatically removes everyone.

Losing O ends light-role Step and summary access; independent S can survive. Session expiry signs out; removal ends scope despite a valid session. Add no TRUST feature or readiness promise.

## Data and request behavior

Use CORE entities and PLAN’s mutation ledger. New UUID tables have indexed FKs, checked values, bounded JSON and UTC times. Nullable actor references use SET NULL; Plan and Deal children cascade. Source references must not block deletion.

| Addition | Minimum contract |
| --- | --- |
| Participant scope | Nullable plan_id and deal_id with an exactly-one-parent CHECK. Only lenders have a Plan parent; Deal rows keep plan_id null and derive owning Plan. Add indexed Plan FK and unique `(plan_id,user_id) WHERE plan_id IS NOT NULL AND removed_at IS NULL`. Retain the Deal index and existing inserts without backfill. |
| Participant profile | Nullable bounded display_name and company with nullable actor and time. Email resolves through account. No global directory. |
| room_invitations | Owning plan_id, nullable deal_id, email, role, optional name and company, unique token hash, buyer, expiry, state, accepting user and Participant, attestation and timestamps. Actor FKs use SET NULL. An immutable bounded JSON **selection_manifest on this row** holds up to 50 Step ids and assignment, origin, status and attachment evidence, never text. |
| room_invitation_steps | Indexed composite invitation and Step key. Manifest survives source deletion and remains authoritative. Separate Plan and Deal partial unique invitation indexes enforce pending email uniqueness. Expired predecessors are revoked under lock, not through time-dependent predicates. |
| room_sign_in_returns | Unique return hash, invitation FK, 15-minute expiry and nullable consumed time and user. Store no raw room token, code or email. Expiry denies access before cleanup. |
| room_limit_events | Checked scope, subject key, DB time and index as defined above; no raw email or IP. |
| Auth admission | Nullable user.room_invite_only with the server-only field and creation hook. Null preserves ordinary behavior. |
| DOCS contribution | Nullable target Step, Participant and assignment revision on document_uploads. Extend reservations for Participant quotas and the combined per-Plan light-role quota. Keep Participant UUID attribution after parent deletion until disposal; no agent or lender upload authority. |
| step_questions | Cascading Step PK, Plan and nullable Deal, requested role, bounded question and context, revision, current_answer_id, nullable assigned Participant FK or membership UUID snapshot. Step remains sole owner, status, date and completion source. |
| step_question_answers | UUID, cascading question FK, immutable text, nullable author and Participant FKs SET NULL, historical role value, kind (professional or household_reported), optional received date and server time. Role is not an FK and survives Participant deletion. current_answer_id uses SET NULL. |

Invitation plan_id is owning Plan; Participant uses an exclusive parent for compatibility. Plan S requires matching Plan lender and null Deal Document. Deal S requires exact Deal. Guard uploads, questions and NOTIFY with these discriminated scopes, never null equality or an unrelated-parent union.

Keep CORE lock order: legacy agent KEY SHARE before Plan, then optional Deal, Participants, Steps and attachments, then invitation rows in stable order. No network under locks. Compose enrollment and event helpers, CAS revisions and PLAN mutation UUIDs. Lost tokens require replacement.

### Existing events only

Reuse step.assignment_changed, step.completed and step.reopened. Extend typed payloads with an id-only question marker and authorizedByUserId where needed. Acceptance actor is professional; authorizer is buyer. Completion has only its fixed note, never private content.

authorizedByUserId is a user identifier in retained event payloads. TRUST RLT-15 must cover it in erasure along with other actor references; an id-only payload is not exempt from erasure.

Create through the manual-Step path and PLAN mutation record. Add no event type or type CHECK change. NOTIFY retains existing step events. All generic CORE completion paths must apply the same question guards.

Private dynamic GET and prefetch never write or send. Actions reauthorize, transact and revalidate. Use request-local memoization only, no shared auth, question or cookie cache. Await requested mail; after is no queue. DOCS retains its handlers.

Use installed Next 16.4.6 contracts. Sanitize invitation and return paths with CI route templates. Add no third-party embeds, content-bearing callbacks, code exposure or mail-inspection endpoint.

## Schema rollout and trigger compatibility

RLT-63a extends public.revoke_membership_deal_access() from Deal joins to direct Plan lenders. Preserve fixed search path, Plan-first locks, user-scoped writes, two-second timeout and containment. Membership and invite epochs deny independently of cleanup.

This requires **CREATE OR REPLACE FUNCTION**. Generate nullable scope SQL first and a separate drizzle-kit generate --custom function migration second. Keep trigger name and timing.

Update `scripts/deal-schema-support.ts` and apply preflight with explicit exact CORE and ROOM definitions, including Participant expansion. ROOM apply checks CORE shape, expands nullable scope and indexes, replaces the function, then verifies ROOM shape. Re-run verifies and skips. Partial or unrelated definitions fail closed. Updated CORE apply and backfill checks recognize the complete successor without replay or downgrade.

CORE’s rollback-deal-membership-trigger.ts still drops trigger then function without definition comparison. Before owner-approved emergency rollback, disable **all professional entry points**, including Plan lenders. Retain tables and completed revocations. Reconcile and revalidate before re-enabling. App rollback alone leaves the function installed.

RLT-28’s build and runtime env schema gains server-only **ROOM_PLAN_LENDERS_ENABLED** and **ROOM_INVITES_ENABLED**, boolean and false by default. The first gates Plan Participant writes until all readers and reconcilers are compatible. The second gates Create, Replace, new-invite signup and first enrollment until auth, Create search and metering writers are compatible. Owner retires old deployments and drains requests before enabling. Turning off invitations retains accepted data and access.

Run npm run db:generate and db:check in implementation. Test fresh and prior local shapes, legacy writes and apply scripts; rebase metadata. Only new tables and nullable additions are allowed except the required Participant deal_id relaxation and reviewed function replacement. Legacy roles stay unchanged.

Shared Neon has **no Drizzle migrations table**. Owner approves a bounded idempotent script and applies only new reviewed SQL. Never run db:migrate, replay migrations, migrate at startup, backfill automatically or test on the real database. Preserve data and compatible rollback readers; never restore NOT NULL over Plan rows.

## Verification and PR plan

Start implementation with an observed failing suite named `docs/specs/deal-room.md`. Use synthetic fixtures, fake transports and time, Vitest, PGlite, Playwright and axe. Prove independent locks in disposable local Postgres, never Neon. Run relevant checks and finish with no open review issues.

RLT-63a isolates schema compatibility before invitations; RLT-64 and RLT-65 remain one PR each. All require CORE RLT-103 and RLT-34, plus RULES RLT-36 and RLT-104. Consume RLT-37 evidence without ingestion or live keys. Missing guidance stays Not on file.

PLAN dependencies are RLT-44, RLT-45, RLT-110, RLT-111 and RLT-46. DOCS is **RLT-60 (60a) and RLT-117 (60b)**. NOTIFY RLT-55a meters mail; RLT-55b supplies reminders. No new AI or RULES schedule is needed.

| PR and dependencies | Changes | First failing test and proof | Schema and owner action |
| --- | --- | --- | --- |
| **RLT-63a: Plan lender scope.** CORE, PLAN RLT-44, RLT-45, RLT-110 and RLT-46; RULES RLT-36 and RLT-104. | Add exclusive scope, Plan grants and assignment guards. Extend membership cleanup and its definition checks. Extract transaction-taking enrollment and add both ROOM env flags. | `tests/room/scope.test.ts`: **“A Plan lender reads financing work without a Deal or search membership.”** Prove F ∪ O reads, O completion, Plan S, cross-scope denial and unchanged Deal permissions. Test legacy writes, repeated apply, unexpected definitions, trigger rollback and forced-cleanup-failure revocation. | Generate nullable scope SQL and the custom function migration. Owner approves and applies them in that order. Deploy compatible readers before enabling Plan writes. |
| **RLT-63b: Lender invitations and rooms.** RLT-63a; PLAN RLT-44, RLT-45, RLT-110, RLT-111 and RLT-46; DOCS RLT-60 (60a) and RLT-117 (60b); CI RLT-30; NOTIFY RLT-55a and RLT-55b. | Add invitations, return references, authentication admission, profiles, lender screens and **Share with Plan lender**. Integrate Plan lender reminder eligibility and baseline. Keep professional uploads disabled. | `tests/room/invitations.test.ts`: **“A forwarded link cannot enroll a different mailbox and acceptance assigns only the confirmed work.”** Cover roster conflicts, pending replacement, preview identity, opaque callbacks, stale work, single use and accept-removal races. `tests/room/reminders.test.ts`: **“An assigned Plan lender receives only their own Step reminder after opting in.”** Test mail-off states and phone authentication with axe. | Add invitation, selection, return and limit tables, plus nullable profile and admission fields. Owner approves new SQL and deploys all compatible auth and scope writers before enabling invitations. Existing sender and metering setup remains required. |
| **RLT-64: Light roles.** RLT-63b; CORE and the same PLAN rows; DOCS RLT-60 (60a) and RLT-117 (60b); NOTIFY RLT-55b. | Add four role choices, O-only screens, assigned DOCS uploads with Participant and aggregate Plan quotas, terminal states and light-role reminder eligibility. | `tests/room/light-roles.test.ts`: **“An inspector signs in with a code, uploads to their Step and sees nothing from another Step or Deal.”** Parameterize all roles and test publication races, hidden dedupe, shared caps and byte cleanup. `tests/room/reminders.test.ts`: **“An assigned inspector receives only their own Step reminder after opting in.”** Test removal at send and hidden counts. Include household completion without adoption and phone accessibility. | Add nullable DOCS intent fields and Participant reservation attribution. Owner approves generated SQL. Existing DOCS storage and NOTIFY rollout gates apply. |
| **RLT-65: Shared Ask task.** RLT-64; CORE and the named PLAN rows. Integrate PLAN RLT-47, COST RLT-48, DEAL RLT-58 and RLT-59, and DOCS RLT-62 entry points as they ship. | Add manual Step questions, private answers, context adapters, household fallback, explicit assignment and fixed completion notes through every entry point. Reuse existing events. | `tests/room/questions.test.ts`: **“An attorney answer stays private when another agent reads Step completion history.”** Assert fixed notes and no text in events, including household-owned completion. Test gap nonconversion, independent source-Step completion, private estimate and clause context, unavailable sources, reopening, reassignment and atomic retries. Test each shipped composer entry point by keyboard and phone. | Add step_questions and step_question_answers. No event-type CHECK change. Owner approves and applies only new SQL. No AI or immediate-mail activation is implied. |

CORE Steps and PLAN components suffice before DEAL’s timeline ships. RLT-65 replaces every shipped Ask panel; later entry points use the same tested adapter. Unavailable readers stay unavailable. NOTIFY RLT-56 retains its policy for independently authorized household and search-agent scopes; Plan lender and light-role participation receives no digest.

RLT-64 also starts the quota proof **“Combined light uploads preserve half the Plan for the household.”** Across several Participants, accept exactly 64 MiB or 40 records, then reject the next byte or record with the shared-limit copy. Test both boundaries independently and a concurrent last-slot race. Prove household upload can still use the remaining 64 MiB and 60 slots, subject to other DOCS caps. RLT-63b and RLT-64 prove that an enabled legacy digest preference cannot select these ROOM scopes for a weekly email.

Also test live signup eligibility after LAUNCH; rejected admission-field injection; revoked invites with valid codes; scanner and return replay; unchanged legacy invitations; actor versus authorizer; Plan grant revocation; quota races; upload without S creation; and private canaries absent from history and unrelated payloads.

## Cost

**Default spend is $0.** [Resend pricing](https://resend.com/pricing), checked **2026-11-12**: Free is $0, 3,000 monthly and 100 daily. Existing caps apply. No purchase, overage or account is authorized.

Six professionals with one invite and two sign-ins each add 18 emails per household, **180 for ten**. Together with NOTIFY’s modeled 1,000 other emails, that uses **1,180 of its 1,200 monthly headroom**, outside 1,800 scheduled envelopes. Additional traffic can fail under shared ceilings. Copy links reduce sends but never justify higher caps. DOCS keeps its capacity policy; ROOM adds no AI or legal-source spend.

## Open questions for the owner

None. Identity stays name, email, company and role. Existing NOTIFY, DOCS and TRUST approvals remain; add no paid service or privacy, legal or retention promise.
