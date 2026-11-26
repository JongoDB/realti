# Plan

| | |
| --- | --- |
| **Status** | Proposed; implementation requires approval of this spec. |
| **Spec path** | `docs/specs/plan.md` |
| **Tracking** | [RLT-7](https://linear.app/jongodb/issue/RLT-7), P1 PLAN; RLT-44–RLT-47 |
| **Depends on** | [Product vision](product-vision.md), Plan and roles and Principles 2, 7, 8, 10–12; [CORE](deal-model.md); [RULES](state-rules.md); [PROP](property-facts.md); [CI](ci-hardening.md) |
| **Amends** | RULES' Plan-wide well and septic mapping, structured gaps and topic-phase metadata; CORE's read provisioning, fact writer and generated-Step guards. Other CORE contracts remain. |

## Problem and decisions

PLAN supplies sourced pre-contract work without requiring an agent, pack or paid key. Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Explicit saved-home context; one enduring Plan. | Property answers and completion must not travel silently. |
| Renders, prefetches and previews are read-only; generation uses actions. | Navigation must not create or repair work. |
| Intake is the sole fact writer, including CORE calls. | Every answer needs provenance and as-of. |
| Structured RULES gaps become buyer-owned Ask Steps. | No prose parsing or professional-adoption dependency. |
| Explicit one-to-one replacement review. | Preserve pins, edits, dates and completion. |
| Inactive contexts resume existing work through Use this home; only explicit Move to earlier work sets earlier_at, without restore. | Switching homes must not duplicate Steps or erase history or completion. |
| Proposals live on origins until date confirmation. | Proposed arithmetic is not a deadline. |
| Another home's link previews until Use this home. | Exploration must not change context. |
| Household completion records a note and actual actor. | Professionals need not join to keep work moving. |
| National explanations stay separate from state rules. | Do not invent law, costs or eligibility. |
| No Deal-only route or Deal-phase generation. | DEAL and ROOM own that P2 work. |

Use CORE commands and guards and RULES adapters, preserving stored realtor; never invent check passes.

Consume CORE jurisdiction DTOs and **RLT-54's spec row**, without property lookups. COST owns estimates, DOCS bytes and wire safeguards, NOTIFY delivery. **DEAL supplies Deal inputs, Steps and dates; no Deal generation or jurisdiction snapshot here.** ROOM owns professional surfaces.

## Plan screen and home previews

Add Plan for buyer, partner and active agent, never family. Homes remains the landing page. `/s/[searchId]/plan` accepts an authorized homeId from View Plan for this home. Phone navigation (web below 1024 px and the iPhone app) stays at five or fewer tabs: Homes, Offers, Add home in the center, Plan and Brief for buyer, partner and active agent; Homes, Add home and Brief for family. People moves to a phone top-bar button beside the account avatar, showing up to three member avatars, named **People** for accessibility and linking to `/s/[searchId]/members`. Desktop navigation at 1024 px and up is Homes, Offers, Plan, Brief and People, with family receiving neither Offers nor Plan. The Get started invitation step and `inviteRealtorHref` remain unchanged. The native bridge adds `plan` and keeps `.max(5)`. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

Another home's link shows **Preview for <address>**, computed in memory without writes, Step IDs, mutations or history controls. Agents see preview only. Buyer and partner get **Use this home**, a guarded action that saves context and generates. Before first build show preview with **Build my Plan**. Without a home: national preview and **Choose a saved home to see its state and local steps**. Never auto-select or type location overrides.

Screen order:

1. Your Plan, search name, Before contract or Under contract, and home address. Household controls: About your purchase, Use this home, Build my Plan and Refresh Plan. An active Deal fixes its displayed home; other-home previews remain separate.
2. Coverage and review notices; Refresh proposes changes, Review Plan changes accepts them. Source warnings survive completion.
3. Next up, first actionable Step below. If none: **No unfinished steps on file**; unresolved coverage remains, never a legal-readiness claim.
4. Ordered work, Later previews, collapsed Completed and Earlier work with authorized counts. Detail preserves context and back navigation.

**An offer request does not start a contract timeline.** No P1 contract intake. DEAL data leads with dated work, then Before-contract work still open. Show closed work under After closing and terminated work under Earlier work. ROOM owns future Deal-only entry; no `/s/*` access extension.

### Rows, sources and order

Rows show title, status, owner, due state, reason and sourced as-of. Details add permitted citations, applicability, derivation, documents and history. Every guide Step, gap and date proposal, including Confirmed content, displays:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

Keep RULES' original badge plus live Needs re-check, Rule updated, Retired and overdue warnings, never a successor's confirmation. Distinguish source effective date, last verified and input as-of; unknowns say Not on file with who to ask. Unsourced manual work: **Source: Not on file · Ask your agent or attorney**. CORE separately guards Document title and quote; unavailable sources say **Source document unavailable · Ask the household to share it**. Metadata alone: File: Not on file. Required copy missing: **Document: Not on file · Ask your <role> for the signed copy**. No upload control before DOCS.

In P1, a declared `requiredDocumentCode` always shows **Document: Not on file · Ask your <role> for the signed copy**, even when attached Document metadata contains a storage reference. A form code does not establish an association with CORE Document categories; never suppress this guidance by category, name or storage reference. A pointer alone proves neither availability nor a signed copy, so never claim **Signed copy on file**. DOCS owns future trusted availability and signed-copy checks. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

Open order: (1) past-due confirmed dates, (2) today's confirmed dates, (3) future confirmed dates ascending, (4) unresolved deadline proposals and anchors, (5) undated work. **Gap Steps always use group 5.** Ties: phase, national order below or RULES topic order, semantic key, Step ID. Phase order: pre_offer, under_contract, closing, post_close; post-closing work stays Later until closed. Completed sorts newest completion first then ID. Earlier work is never actionable or Next up.

Review decision 2026-11-25: household-set manual dates sort with dated work in groups 1–3 by due date (past due, today, then future ascending), labeled **Household-set date** with setter and as-of, never confirmed. Past dates use **Past due in the Plan · Confirm status with your <role>**, without a legal claim. Legacy dates without evidence never enter groups 1–2 or receive past-due styling: they stay in group 4, ordered by retained date ascending before normal ties, with **Date confirmation: Not on file · Ask your <role>**. Gap Steps always stay in group 5.

Review decision 2026-11-25: within group 4, legacy dates come first by retained date ascending; proposals and anchors follow using normal ties only, never their proposed arithmetic date. Within each phase, national template Steps come first in national order, then RULES Steps in topic order, then semantic key and Step ID. An active Deal's open work uses this open order and leads the Before-contract work still open. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

Unfinished work of a closed Deal goes in **After closing**, using the same open order and remaining actionable; post_close work leaves Later when the Deal closes. Next up takes the first actionable Step from the main ordered work, falling back to the first unfinished After closing Step only when the main work is empty. **No unfinished steps on file** appears only when both are empty. Completed is the single home for all finished work, including closed-Deal Steps, sorted newest completion first then ID; After closing contains only unfinished work. Terminated Deal work stays read-only under Earlier work, never Next up.

Claude settled these in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse any of them.

Rule owner initially uses askRole; domain maps lender→financing, title and attorney→title, inspector→inspection, insurance→insurance, other→general. Buyer and partner reassign through CORE; no autoassigned person or overwritten choice. Before a Deal, lender and light roles have role-owned work only. **Lender · Unassigned** never blocks household completion.

### National starting checklist

Reviewed templates hold ID and version, reason, source with short excerpt, verified **2026-11-12**, owner and order. CORE source is manual with URL and quote together. No runtime fetch; revisions require review and source recheck.

| Order and template | Title, owner and source |
| --- | --- |
| 1 · buyer_agreement | **Review the buyer agreement and agent pay**; buyer, general, even without an agent. [NAR guide](https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements); copy below. |
| 2 · preapproval | **Get pre-approved if you plan to borrow**; lender, financing for known noncash financing. Unknown gets an intake gap; cash gets no loan task. Underwriting paperwork stays in the lender portal. [CFPB mortgage shopping](https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/). |
| 3 · cash_to_close | **Understand cash to close**; buyer, general. Discuss down payment, costs and agreed credits with lender and title. [CFPB Loan Estimate](https://www.consumerfinance.gov/owning-a-home/loan-estimate/). Until COST: **Estimate: Not on file · Ask your lender or title company**; no invented amount, rate or exemption. |
| 4 · assistance | **Ask about homebuyer assistance**; buyer, general. [CFPB mortgage shopping](https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/) supports asking the lender about state programs. COST supplies official links and criteria; otherwise **Programs: Not on file · Ask your lender**. No eligibility decision. |
| 5 · title_contact | **Verify your title or closing contact early**; buyer, general. Establish trusted contact and phone independently before instructions arrive. [CFPB closing-scam guidance, June 3, 2019](https://www.consumerfinance.gov/archive/blog/mortgage-closing-scams-how-protect-yourself-and-your-closing-funds/), checked 2026-11-12. Checklist acknowledgment only; DOCS owns verified contacts, phone confirmation and changed-instructions checks. No bank, account or routing data or wire instructions. |

State and local work follows common ordering; retain separate national and state pins and cross-link topics. Later always previews **Check homestead filing after closing**; absent rule and date: **Filing rule and date: Not on file · Ask your tax collector or title company**. Before a Deal this is no CORE Step or universal deadline claim; DEAL creates Deal-scoped post-closing work. No hard-coded filing date or state branch.

## Household facts intake (RLT-44)

Intake is optional: Yes, No and Not sure booleans, RULES financing enum plus Not sure. Save facts and Save and continue share one write; retain errors and input. No answer gates viewing or completion. Known answers show source and as-of date; unknowns show **Not on file · Ask your <role>**.

| Input | Contract and follow-up |
| --- | --- |
| Financing, first-time buyer, home to sell | CORE `financing_type`, `first_time_buyer`, `home_to_sell` map to RULES `household.financing`, `household.firstTimeBuyer`, `household.homeToSell`; ask lender, lender, agent respectively. A general first-time answer proves no state exemption. |
| Preferred move date | Optional date-only household preference: **Your target, not a contract deadline**. Never maps to `events.closing` or dates Steps. |
| Primary residence | Optional `household.primaryResidence`; ask lender. |
| HOA, condominium, private well, septic | Separate home-scoped booleans: `home.hoa`, `home.condo`, `home.well`, `home.septic`. Ask agent for HOA and condo and inspector for well and septic. Defer until a home is selected. |
| Location | Read-only CORE resolved state, county, subdivision, place and district with Census source and date. Never typed or inferred from postal city. RULES chooses the legal unit. |
| Other national and declared facts | Ask only for relevant RULES missing keys, with declared labels, types and bounds. Confirm property type and units explicitly. Marriage or partnership is optional for a relevant title question; collect no spouse identity or ownership shares. |

When a rule's condition is known false, intake asks neither its missing scope keys nor its effective-date event, because that rule cannot apply.

Render terms, events, money and taxAttestations generically from pack declarations. RULES validates keys, types and bounds; preserve zero and false. Declared inputs belong to that home and address, never another home or future contract. Reported events are planning inputs, never signing evidence or receipt=upload. DEAL confirms its own effective date.

### Storage and provenance

CORE plans.facts gains optional `intake`: schemaVersion 1, integer revision, nullable contextHomeId and targetMoveOn, household map and homes map keyed by home UUID plus address key. Values use RULES `{value,provenance,asOf}` with nullable recordedByUserId and optional professional-confirmation metadata. Locked patches preserve unrelated namespaces and synchronize the three CORE household primitives with their envelopes. Reject >128 KiB without truncating: **Too much saved intake data. Clear unused answers before saving more**.

Review decisions approved on 2026-11-12: intake's selected home scopes answers only. Saving never switches the active `contextHomeId`; **Use this home** owns that change and `plan.context_changed`. A deleted stored context becomes null without blocking household saves. Resolve a required answer home only for home-scoped answers. On a successful save, remove answers for deleted homes and changed address keys, remove empty containers, and list removed keys in the facts event without values. Revision checks precede no-op returns. A current-revision empty patch with no preference or scope cleanup returns the current revision without a write or event; clearing an already unknown answer also writes nothing.

An existing but unreadable intake must fail closed: return `intake_unreadable`, show **Saved answers could not be read, so nothing was saved.**, log only the static code, and preserve all saved data. Empty defaults apply only when intake is absent in the write path; reads may remain lenient.

**Amend RULES' Applies when adapter paragraph (line 130 at this base): Plan-wide well and septic no longer map to national home keys**, because they identify no home. Retain them and hoa_or_condo for compatibility; reconfirm for a selected home. Combined HOA and condo proves neither boolean. Legacy metadata and mismatches show **Source and as-of date: Not on file** and evaluate unknown until confirmed. CORE JSON CHECKs stay unchanged.

Intake is the only writer: delegate CORE PR #15's updatePlanFacts, including internal callers, to it or remove the function after replacing callers. No bare-fact bypass. Normal saves derive actor and server time and household_confirmed; show **Entered by <member> · As of <date>**. Clients cannot select provenance or actor. Ordinary edits downgrade prior confirmation; clearing removes evidence, not creates false.

Record professional confirmation is a separate household action: value, relevant role, nonfuture confirmedOn and **I confirmed this answer with this professional**. Store professional_confirmed plus role, date, actual recorder and server time; show **Professional confirmation reported by <member> · <role> · <date>**, never a professional click. Title or attorney can confirm exemptions and property zone; others use declared askRole. Eligible or ineligible tax attestations require this action and RULES validation; unknown stays unknown. No account or eligibility inference. Main-form exemptions and property zone show the saved value and source, link to the separate confirmation form, and allow only clearing to Not sure. Compare confirmedOn with today in the property zone when known; otherwise allow through the next UTC date. The date input uses that same maximum.

Document_confirmed comes only from DEAL and DOCS' guarded same-scope Document and locator adapter. Census comes only from current CORE context and resolution time; show vintage separately. No upload-time receipt inference or promotion of PROP's Modeled and Likely facts into confirmed household inputs.

Raw inputs and recorder metadata stay household-only. Agent Plan access follows [product vision, Who is in a deal, line 54](product-vision.md#who-is-in-a-deal), within CORE scope. Applicable Steps and public conditions can imply answers. Before Save: **Your answers shape steps that invited professionals can see. A step may reveal which circumstances apply. Leave an answer Not sure if you do not want it used.** Professional DTOs omit raw facts and target dates; say Based on confirmed purchase facts. No demographics, buyer scoring and routing, PROP publication or RULES AI. Store no cached names or emails; TRUST erases recorder IDs with CORE attribution.

## Generation, gaps and refresh (RLT-45a)

CORE ensures a Plan on search creation. **GET, render and prefetch never write**, even to ensurePlan or participant reconciliation. Add a CORE read mode that authorizes current access without provisioning or repair; stale access still denies. Legacy searches without a Plan get an in-memory preview. Preserve command provisioning and one role policy.

Only buyer and partner Server Actions—intake save, Use this home, Build my Plan and Refresh Plan—ensure and lock the Plan and commit generation and events atomically. Retry interrupted work explicitly. Agents read work and previews with **The household can refresh this Plan**. Read-time calculations and warnings stay in memory.

Evaluate confirmed national and current-pack facts and current jurisdictions against accumulated imported releases and live checks. Retain other historical inputs. Selection as-of is property-local server date, or labeled UTC if zone unknown, never a contract or receipt date. Reuse RULES applicability, version selection, arithmetic and allocation. Materialize pre_offer tasks, periods and gaps only; later phases preview. Readiness uses the full pack. Household fact saves sync the displayed context; other built contexts require explicit Refresh. Switching homes never transfers completion to another context.

Review decision 2026-11-13: without a selected home or resolved state, only national templates and the national financing Ask materialize; RULES topic and local gaps remain read-only previews with the location notice. The national financing Ask always has household context, so selecting or switching homes cannot duplicate it.

Review decision 2026-11-13: only Build my Plan and Use this home perform the first build. Its first plan.steps_generated event is the durable built marker; an intake save or Refresh before that marker creates no Steps, while subsequent intake saves synchronize the displayed context even if its prior Steps were removed.

### Structured gaps

RLT-45a changes Evaluation.gaps in lib/state-rules/evaluate.ts to **{text, ruleId:string|null, topic:string|null, askRole, coverageCauses?:string[]}**, with RULES' professional-role enum. Set metadata at creation; text stays **byte-identical** to today's strings. Callers read .text; none parses prose. Internal calculator strings can remain, with metadata attached at the evaluator boundary. Deduplicate identical text: prefer rule metadata, then RULES topic order, then rule ID; other causes remain in unknown and detail. Evaluation.conflicts becomes the same structured-gap array type as Evaluation.gaps, referencing those objects. The first failing test belongs to the state-rules suite and names its spec.

Add generic topic-phase metadata alongside RULES' current coverage list (which has none); no pack meaning changes. A referenced rule's phase wins, otherwise topic phase below, otherwise pre_offer.

| Topic | Phase |
| --- | --- |
| disclosure, sale_prices, property_regime, buyer_agreement | pre_offer |
| attorney_review, option_due_diligence, periods | under_contract |
| funding, taxes | closing |

RLT-43's optional coverageCauses list is validated by RULES: 1–16 unique, sorted plain strings of 1–80 characters from code or pack display labels only. Union it before text deduplication and render it as text in the existing shared gap reason/full-text details. No PA IDs, topic-to-PA wording switch, source/prose parsing or new UI are needed. Other gap reasons remain unchanged. This presentation list changes no applicability, eligibility or phase.

When causes change on an existing shared Step (for example, tax becomes covered while local disclosure remains missing), retain the semantic key `gap:<SHA-256(text)>` and property context. Refresh creates no second active Step and silently rewrites neither open nor completed material fields. Reason changes enter the existing 45b comparison/review flow. Explicit adoption uses the existing replacement/history rules; any predecessor retains its completion/history, and the unique active semantic origin remains enforced. Keep preserves the current work and suppresses the unchanged proposal. Completion supplies no shared fact, check, confirmation or readiness.

Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it.

Gap Step contract: owner_role **buyer**, domain **general** (CORE has no Ask domain), unassigned, phase above, ordering group **5**, all date and counting fields null. AskRole identifies the professional to consult. Reason: **Some information is not on file. Ask your <role> to confirm it before relying on this part of the Plan.** Persist text as title if ≤200 Unicode characters; otherwise first 199 plus ellipsis, retaining full text on origin. Completion supplies no fact and clears no coverage gap. Only pre_offer gaps materialize; others preview in Later. Missing local requirements always include **Local rule not on file: ask your title company**.

### Proposals and origins

Tasks use effect label, rule explanation, default owner and domain and pinned toCoreSource. Period titles use the same 200-character rule; retain full statement and reason. Their date proposal lives on origin only. Required document codes give guidance, not access. Unknown and calculation questions become structured gaps without duplicates. Facts, fees and taxes supply cited context or COST handoffs, never payment or eligibility tasks; preserve RULES' incomplete-subtotal and conflict semantics.

New **plan_step_origins**: step_id PK and FK cascade; indexed plan_id FK cascade; immutable context_key (household or home:<uuid>:<address-key>); origin_kind (national, rule, gap); semantic_key; nullable origin_version; phase; input_hash; immutable generated_fields JSON; nullable date_proposal JSON, reviewed_proposal_hash, superseded_at, earlier_at, dismissed_at, superseded_by_step_id FK SET NULL; timestamps. Unique (plan_id, context_key, semantic_key) where superseded_at, earlier_at and dismissed_at are all null. Validate scope under CORE's Plan-first lock.

generated_fields stores original generated text and source, full gap text, input references, as-of and template verification; it holds **no date proposal**. date_proposal stores nullable local date, RULES convention, input hash and pinned rule version. Keep comparison evidence immutable while updating unconfirmed proposals. Professionals never receive raw answer and proposal maps. CORE retains actual rule pin and primary quote; extra citations resolve from that immutable version. National and gap sources are manual; missing evidence has null URL and quote.

input_hash covers relevant fact values and provenance, address context, pack content, status and check revisions and selection date; never names or raw documents.

Semantic keys: template ID, rule ID (not version), gap:<SHA-256(text)>. Metadata cannot change gap identity. Concurrent same-proposal actions create no duplicate Step or event. A dismissed tombstone suppresses that key and context across versions. When an Earlier same-key candidate applies again, offer explicit adoption as new todo work even if its material hash is unchanged, alongside **Keep in Earlier work**. Keep records the proposal hash and suppresses that proposal until its evidence changes. Show one proposal per context and semantic key, using the newest Earlier origin; the archived Step stays read-only history. Keep and earlier choices record the reviewed proposal hash so unchanged refresh cannot recreate work; a changed proposal can be offered for explicit review. Manual Steps have no origin.

### Missing guidance and changes

| Situation | Behavior |
| --- | --- |
| No home or state | National work; **State and local steps: Not on file · Choose a saved home; ask your agent or title company to confirm its location**. |
| No usable pack or version | National work, existing Steps and topic and local gaps; **State guidance: Not on file · Ask your agent or attorney**. Never synthetic guidance or fallback to an older version. |
| Readiness incomplete | **State guide not ready · Some steps are not on file**, with follow-up. New guidance needs RULES permission; existing work remains. |
| Private use | Exactly RULES_PRIVATE_USE_ENABLED for the admin-owned search: checked nonfixture AI-drafted or Confirmed guidance with warnings. No other-household or signup bypass. |
| Local data missing | Eligible state work plus local and date gaps, never zero. Census not_in_place proves absence; stale or unavailable place does not. |

CORE masks stale geography after address edits. Group another home's or changed-address work under Earlier work **by context_key at read time**: no writes or earlier_at. It is read-only while inactive. **Use this home** resumes its unarchived Steps with history and completion intact. Generation reuses existing origins, never a fresh Step set for an existing context; Refresh synchronizes newly applicable keys. Evidence changes warn and require review, never rewritten completion. Readiness never hides history; no external calls.

## Change review and dates (RLT-45b)

Review decision 2026-11-25: replacement takes the new rule pin bundle and starts todo without completion, attachments or grants; the predecessor retains its own as read-only Earlier work. Compatible household title, reason, domain, owner and assignee edits carry by default, with each old and proposed field shown side by side and explicit per-field adoption. An invalid carried assignment is omitted, leaving the successor unassigned with **Not carried over** and a fixed reason; an invalid explicitly selected assignment returns `validation`. A confirmed rule-derived date never carries and needs fresh **Confirm date**. A household-set manual date carries with its original setter and as-of, all counting fields null, unless the household chooses to drop it and use the proposal. Current access, including membership and the search fence, is authorized before actor-and-command-bound receipt replay under the Plan lock, then state checks. A recorded success replays without writes even after archival; another actor or command gets `validation`. New mutations on superseded, dismissed, explicitly archived or inactive-context Steps return `step_read_only`; generated `deleteStep` instead returns `generated_step_requires_removal`, including when archived. Revoked or fenced actors receive the access error, never the receipt. An anchor-only date change with the same pin appears in review with old and proposed dates and derivations, offering **Confirm new date** and **Keep existing date**, never Replace. Confirmation recalculates through RULES with the exact pin and fresh input, rule and status hashes under the Plan lock, updates the same Step without changing completion, assignment, edits or history, and records the old date and derivation in the confirmation event. Keep records the proposal hash; changed evidence prompts again. A changed pin, rule, source, title or content still requires replacement with new todo work. Date confirmation remains forbidden on read-only Steps. Claude settled these in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse any of them.

Sync adds new work, holding replacements for review; it never silently changes existing text, owner, assignment, pin, quote, date, attachment, status or completion. Review Plan changes shows cause and old and proposed fields. Buyer and partner choose Keep existing step or Replace with proposed step; inapplicable work offers Keep for follow-up or Move to earlier work. Keep records proposal hash; changed evidence prompts again. Source warnings and unresolved gaps remain.

**One Step replaces one Step in P1.** Multiple replacesRuleIds, or multiple successors for one predecessor, produce a review gap. A single replacement is held until acceptance. Supersede the predecessor before successor insertion; new Step starts todo, without transferred completion, attachments or grants. Preserve compatible household edits and ownership by default, requiring explicit selection to adopt differences and validating assignments. Reuse an identical existing successor unchanged; different hash rejects stale review. Link IDs in the event; retain original work. If an existing active successor differs from the current proposal or its source has changed, identify that work and offer Keep until its own review is resolved. A fresh comparison can then reuse the accepted successor unchanged; its current revision participates only in the submit freshness token, never Keep's stored comparison. The stored comparison binds the successor Step ID, whether it requires review and its material review hash, excluding ordinary Step revisions and unconfirmed date proposals.

Superseded, dismissed, explicitly archived and inactive-context work is **read-only**: no start, reset, complete, edit, reopen, reassign or date confirmation. It appears only under Earlier work; exclude it from Next up, actionable lists, NOTIFY and future Deal surfaces. CORE denies these mutations with **step_read_only**, tested directly. After authorization, deleteStep instead uses the generated-Step error below, even when archived. CORE revocation cleanup may clear invalid assignments; users cannot restore explicit archives; selecting an inactive context resumes its unarchived work.

Generated Steps cannot be hard-deleted. **Remove from Plan** sets dismissed_at, moves to Earlier work and leaves a tombstone sync must respect. CORE deleteStep returns **generated_step_requires_removal** for an origin; manual deletion remains. Only an explicit **Move to earlier work** sets earlier_at; replacement sets superseded_at. Neither has P1 restore. Archive events commit atomically; none negates a requirement.

### Dates

Generation leaves **due_on, counts_from_on, counts_from_key, period_days, day_basis and counting_convention all null on the Step**. Origin date_proposal alone holds proposed date, convention, hash and pinned version; unresolved input gives no proposed date and an Ask gap.

Confirm date recalculates with current facts and the **exact pinned rule version**. If the stored proposal differs, show the new date and derivation and require its confirmation. Submission rechecks input, rule and status hashes under Plan lock; stale or ineligible evidence cannot save. Only then write toCoreFields plus confirmation event. Never adopt a successor rule accidentally. Date comparisons and persistence hashes ignore input-envelope recording timestamps and calendar-day drift when values, provenance, arithmetic, pin and selected-version evidence are unchanged. Recheck eligibility against the current property-local date on every confirmation; changed selection, status or checks still invalidate the guard. Diagnostics count created Steps separately from refreshed proposals.

A later anchor updates unconfirmed proposals on intake and Refresh **without change-review prompt**; render calculations stay in memory. Once confirmed, changed inputs and evidence open review and never rewrite due_on. Adopting a new rule still requires date confirmation. NOTIFY owns rescheduling from accepted-change events.

| State | Display |
| --- | --- |
| No intended deadline | No due date; move target is separate. |
| Unresolved | **Due date: Not on file · Confirm <label> with your <askRole>**, listing inputs. |
| Proposal | **Proposed <full date> · Confirm with your <askRole>**; no confirmed urgency. |
| Confirmed | Local due_on, confirmer and date, source and derivation; Document clauses separately guarded. |
| Legacy date without evidence | Retain date; **Date confirmation: Not on file · Ask your <role>**; no invented confirmer or urgency. |
| Manual date | **Household-set date**, setter and as-of. Store old derivation in history, clear operative counting fields; no legal claim. |

Details use RULES' anchor, direction, includeAnchor, calendar or business basis, exact calendar, version and coverage, roll, cutoff, property zone and DST. Missing receipt, year, zone, mixed precision or ambiguous or nonexistent cutoff yields no computed date. Never business=weekdays, receipt=upload or default midnight. Day-count fields follow CORE all-or-none; resolve integer terms and contractEffective→contract_effective. Annual period_days, day_basis and counts_from_key stay **all null**, annual rule and anchor in convention, never 365 days. Absolute confirmed dates retain independent provenance.

Show full date with year and any cutoff, IANA property zone and offset. UTC supports ordering and reminders, never replaces due_on. No cutoff: **Time of day: Not on file · Ask your <role>**. Date-only urgency uses property-local date or labeled UTC if zone unknown, no countdown; timed urgency starts after its confirmed instant. Copy: **Past due in the Plan · Confirm status with your <role>**, never an expired-right claim. Confirmation proves no completion, payment, filing or legal interpretation.

## Completion and collaboration (RLT-46)

Use CORE's matrix, transitions, revocation and origin restrictions. Buyer and partner complete any accessible nonterminated Step; professionals only personally assigned work. Lender F ∪ O visibility is no completion authority. Role ownership grants no access; family, removed and wrong-scope users get no payload or counts. RLT-46 tests CORE createStep fixtures independently of RLT-45.

Household completion of professional work requires **You're marking a step owned by <role or name> done**, What was completed? (trimmed plain text, 1–1,000 chars), and **Mark done myself**. Help: **Visible to people who can see this step. Do not include bank details, underwriting paperwork or private document text.** Cancel writes nothing. Other completion notes are optional.

One guarded transaction stores done, server completed_at, actual session completed_by_user_id and event and note, preserving owner and assignment. Display **Marked done by <member> for <role> · <date and time>**. Later professionals see history only with current Step access. No invitation, account, upload or payment gate; completion proves no signature or professional action.

CORE reopen clears current completion and erasure fields, retaining history. Retry preserves actor and time; races return transition failure or **This step changed. Reload before saving**. Revocation clears unfinished assignment, retaining attribution. Terminated and archived work stays read-only; closed work otherwise remains actionable. P1 household and search-agent controls are reused by ROOM's future professional surface.

### Buyer agreement (RLT-47)

Always show the national explanation alongside any eligible, separately pinned state task. NAR guidance is not a universal state statute. State timing and exceptions require pack authority and dates; otherwise **State buyer-agreement rule: Not on file · Ask your agent or attorney**. The issue description's MD and TX claims are not evidence.

Existing RULES and Plan task eligibility remains unchanged: only a non-explanatory state buyer-agreement task with a known effective date and authority kind law, regulation or public_form replaces the state-gap line; custom and explanation tasks keep it, and a missing last-verified date adds no eligibility restriction. Show the real authority kind and verification date through the shared source component. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

Public copy, paraphrased from the [NAR consumer guide](https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements), checked 2026-11-12:

> A buyer agreement describes the agent's services and pay. Services, duration and compensation are negotiable; compensation is not set by law. Pay must be clearly defined: $0, a flat fee, a percentage or an hourly rate, never open-ended or a range.
>
> NAR's requirement for many real estate professionals took effect August 17, 2024. It calls for an agreement before an agent-led in-person or virtual tour, with exceptions for an independent open-house visit or discussing services. State rules can differ.
>
> Your agreement describes your payment responsibility. You can request and negotiate seller or seller-agent payment. Ask how any contribution affects what you owe and when pay is due.

Ask your agent opens a local panel with Copy questions, never an automatic message:

> What services and homes does this cover? How long does it last? Is it exclusive? What is the pay and when is it due? Who pays if the seller contributes nothing? How can we change or end it?

No agent: **Ask an agent about services and pay; ask an attorney about terms you do not understand.** No referrals, directory or default commission, form reproduction, e-sign or personalized interpretation. Review and discussion can complete the Step without a stored copy; completion never means signed, enforceable or paid. Until DOCS has an available file: **Signed copy: Not on file · Ask your agent for a copy**.

For buyer and partner, show the no-agent sentence only when the search has no active realtor membership; keep the Ask your agent panel in either case. Realtors see the national explanation, state section and signed-copy guidance, but neither the no-agent sentence nor the question panel. Reuse the existing active search membership and role helpers. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

## Events, access and request behavior

New plan_events: UUID PK; plan_id FK cascade; nullable **step_id FK SET NULL**, deal_id FK cascade, actor FK SET NULL; role, erasure marker, typed event and payload, UTC time and mutation UUID. Retain semantic key and context (manual:<step-id>) in payload. Indexes: (plan_id, created_at, id) and (step_id, created_at, id). Unique Plan and mutation ID: primary stores result; child events reference it without mutation ID. Under Plan lock, deduplicate before stale checks; retries return recorded result. Review decision 2026-11-13: a recorded mutation ID replays only for the same command and actor; another command or actor receives validation, and the primary payload records its command identity.

| Events | History |
| --- | --- |
| plan.facts_saved, plan.context_changed | Changed keys, scopes, provenance, report marker and revision; no whole answers. |
| plan.steps_generated, plan.change_reviewed, plan.step_removed | Step IDs, semantic keys, hashes, versions and keep, replace, earlier or remove choice. |
| step.date_confirmed, step.date_changed, step.assignment_changed, step.edited | Changed fields, old and new dates, conventions and assignment, source references; no Document text. |
| step.started, step.reset, step.completed, step.reopened | Status, actual actor, time and optional note. |

Review decisions approved on 2026-11-12: Step command mutation receipts belong to their actual actor; another actor reusing the same mutation ID receives validation failure. A no-op edit writes no event, receipt or diagnostic; edit requests with an explicit mutation ID carry the expected Step version, and a retry after intervening work returns the stale-Step failure. Command diagnostics are emitted only after commit. Sharing events store only a shared marker and participant ID, never a display name; replay may omit the notice. Completion history allowlists Step events even when a Plan-wide event carries a Step ID, and role attribution uses the established display labels. The opaque concurrency token uses public Step identity and time, the existing authorized Step-event revision, effective-assignment presence and erasure marker, never hidden source content or a content hash. Step commands advance updated_at monotonically; the event revision and assignment state also prevent token reuse when legacy revocation reuses or rewinds that timestamp. Reads take one consistent, read-only snapshot for the Step and its history.

RLT-44 supplies storage; RLT-46 hooks CORE commands for atomic event and mutation commits. Legacy history: **Earlier history: Not on file**. Log no reads, prefetch, no-op sync, copy or repeated warnings. RULES, CORE and ROOM retain their events; TRUST owns erasure.

Plan-wide events stay household-only. Professional history uses current Step and Document guards, minimal attribution and scoped counts; omit raw IDs, emails, facts, hashes and proposals. A deleted manual Step's retained event is household-only. Semantic keys grant no access. TRUST owns erasure; no retention or access-log promise. Extend logEvent's union and payload constructor with event names, plan.failed, opaque IDs and numeric revision, count, duration and versions only. Keep authz.denied, fixed messages and CI diagnostics; log no household content or provider bodies. No analytics dependency.

Installed Next **16.4.6** data, handler, caching and after guides were read after npm ci. Dynamic components read only; Server Actions reauthorize, write and revalidate. Request-local React cache only; no shared auth and facts or cookie cache. Generation and events never use after(). No new Route Handler, schedule or hosting configuration; PROP retains scheduling.

### Phone and accessibility

Use existing tokens and lib/copy/plan.ts. One phone column, same desktop order, wrapping at 320 CSS px and 200% zoom; no drag-only action. Semantic headings, lists, definitions and time, text status, 44px actions, labeled fieldsets and Not sure. All actions work by keyboard; focus errors, trap and restore dialog focus, Escape cancels. Announce saves, preserve moving-row focus and input, respect reduced motion, and show loading, empty, retry, stale and pending states. Failed writes never claim success.

## Verification and PR plan

Suites name docs/specs/plan.md; gap compatibility also names RULES. Start red with local Vitest, PGlite, Playwright, axe and fake dependencies. Races use local Postgres.

| PR and dependencies | Changes | First failing test | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-44 Intake:** CORE RLT-34 (34b), RULES RLT-36, merged RLT-35. | Sourced intake, sole writer including updatePlanFacts, event storage. | tests/plans/intake.test.ts: “every fact writer records provenance and unknown is not false”. | New plan_events and JSON extension; owner approves and applies generated SQL before manual deployment. |
| **RLT-45a Generation:** only 44, CORE RLT-34, RULES RLT-36 and RLT-104. | Structured gaps, topic phases, explicit sync, origins, read-only CORE render mode, sole-writer integration. | **First:** tests/state-rules/evaluate.test.ts, RULES suite: “structured gaps preserve every prior text and carry askRole”. Then PLAN generation test “A → B → A reuses Steps and preserves A completion”, asserting no duplicates. | New plan_step_origins; owner approves and applies generated SQL. Existing RULES import and private-use choices only. |
| **RLT-45b Review and dates:** follows 45a; only 44, CORE RLT-34, RULES RLT-36 and RLT-104. | Replacement, archive and delete guards, tombstones, date proposals and confirmation. | tests/plans/changes.test.ts: “refresh preserves confirmed Steps and archives reject every mutation”. | None; normal manual deployment. |
| **RLT-45c UI:** 44, 45a, 45b, **RLT-46**. | Navigation, details, actions and read-only previews. | tests/ui/plan.spec.ts: “another home's link writes nothing until Use this home”. | None; normal manual deployment. |
| **RLT-46 Completion:** 44 storage and CORE RLT-34; **not RLT-45**. | Controls, notes and command history, composed by 45c. | tests/plans/completion.test.ts: “partner completes professional work with a note and actual actor”, using CORE createStep fixtures. | None; normal manual deployment, no professional account or payment gate. |
| **RLT-47 Agreement:** 45c, 46 and eligible RULES evidence including RLT-37. | Explanation, state gap and question panel. | tests/ui/plan-buyer-agreement.spec.ts: “no-agent review never implies signature”. | None; normal manual deployment, no new service or spend. |

45a and 45b consume whatever RLT-37, RLT-38 and RLT-40 have shipped; none is a hard prerequisite. Unchecked imports show their real status. 45c reuses RLT-40's shared source, status and date component. If absent, build its minimal part in components/realti/rule-source.tsx; RLT-40 extends that same component later, never a duplicate.

Split tracker rows after approval; install 45b guards before archiving UI. Require test and zero /review findings. Schema rows generate and check SQL and test fresh and pre-change PGlite plus legacy writes; rebase metadata.

Production and beta share Neon with **no Drizzle migrations table**. Additive tables and nullable columns only; owner approves and applies only new SQL via reviewed idempotent script with shape checks and timeouts. Never db:migrate, replay, startup migration or auto-backfill. Retain rollback data. Owner alone deploys; merge deploys nothing.

Docs only; code follows approval. Claude merges. No real database, deploy, settings, accounts or paid API. **Spend $0**; paid keys optional.

## Open questions for the owner

None.
