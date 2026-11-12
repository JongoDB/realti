# Plan

| | |
| --- | --- |
| **Status** | Proposed; product implementation awaits approval of this spec. |
| **Spec path** | `docs/specs/plan.md` |
| **Product** | realti |
| **Tracking** | [RLT-7](https://linear.app/jongodb/issue/RLT-7), P1 PLAN; outcomes RLT-44–RLT-47 |
| **Depends on** | [Product vision](product-vision.md), especially The Plan and the timeline, Who is in a deal, and Principles 2, 7, 8, 10–12; [CORE](deal-model.md); [RULES](state-rules.md); [PROP](property-facts.md); [CI](ci-hardening.md) |
| **Scope** | Household intake, generated checklist and deadline presentation, Step completion, buyer-agreement explanation. DEAL owns contract intake/confirmation; DOCS owns file bytes and wire safeguards; COST owns estimates/program matching; ROOM owns professional invitations; NOTIFY owns delivery. |

## Problem and decisions

A household can save homes and send an offer request today, but cannot see the work ahead, why it applies, or who can finish it. PLAN turns CORE's enduring Plan and RULES' proposals into household work without guessing legal requirements, waiting for professionals to join, or rewriting finished work.

The decisions below are made in this spec.

| Decision | Reason |
| --- | --- |
| One Plan, with an explicit saved-home context before contract. | Homes in different jurisdictions must not silently share requirements or property answers. |
| Collect a short optional intake, then only the additional facts relevant rules need. | Households can start without an interview or invented defaults. |
| Re-evaluate automatically; add new work, but review replacements explicitly. | Changed inputs must affect the Plan without overwriting dates, edits, sources or completion. |
| Preserve replaced Steps as history and create a new Step for an accepted replacement. | Every completion remains attached to the exact rule and facts it described. |
| Separate proposed dates from confirmed `due_on`. | The calculator organizes inputs; it does not decide this household's rights. |
| Role-owned work remains actionable by buyer/partner even while unassigned. | The household's progress cannot depend on professional adoption. |
| National starting tasks and explicit gaps work without a pack or provider keys. | Principles 11–12 require useful behavior at $0 and honest missing information. |
| Keep homestead work on its originating Deal, with a pre-contract preview only. | CORE forbids moving post-closing work into the enduring checklist. |

### Existing code and dependency boundaries

Checked at `12259a6`: CORE tables are present, but `lib/authz.ts` is still legacy-only and `lib/plans/` / `lib/deals/` do not exist. Use **RLT-34 (CORE 34b, after RLT-103/34a)** for `ensurePlan`, commands and guards; preserve stored `realtor` as Buyer's agent. Do not infer an API from unmerged code.

RULES **RLT-36/36a** and **RLT-104/36b** are merged: `evaluate.ts` returns proposals/unknown/gaps/conflicts/taxes/readiness and `toCoreSource`; `periods.ts` owns calculations, convention validation and `toCoreFields`. Imports have no passing checks: never invent one. RLT-37 supplies ingestion, RLT-38 checks/status, RLT-40 presentation/private-use/corrections. Unchecked data uses the fallback below.

Use `lib/jurisdictions/model.ts`'s current address-key-aware context. Existing `/s/*` pages are authenticated/dynamic. **RLT-54 is in progress:** follow PROP's panel/provenance/scheduling rows, not guessed code. PLAN does not schedule property lookups or change listing facts, brief scoring, offers or family visibility.

## What the household sees

Add **Plan** to the existing search navigation for buyer, partner and active search agent; omit it for family. Homes remains the search landing page. The Plan URL is `/s/[searchId]/plan`; home detail adds **View Plan for this home**, targeting the same page with an authorized `homeId`. A link selects a view, not a saved context or permission grant. Only a buyer/partner's explicit **Use this home** action persists context. With no selection, show **Choose a saved home to see its state and local steps** and the national checklist; never default to the first home, postal state or a typed county.

First screen, in this order:

1. **Your Plan**, search name, **Before contract** or the active Deal's **Under contract** label and home address. Before contract show the saved-home selector and **About your purchase** intake action; during a Deal the home is fixed by that Deal. Always explain **An offer request does not start a contract timeline.** No contract-upload or Start Deal button ships in P1.
2. Coverage and review messages: missing/unready state, unresolved local rules, and changed inputs/rules. **Review Plan changes** opens the proposed diff; it is never a hidden badge. A source/status warning remains even after a Step is completed.
3. **Next up**: first actionable Step under the ordering below, its owner and due state, and an Open step action. If none, say **No unfinished steps on file**; unresolved coverage still stays visible. Never claim the purchase is ready or legally complete.
4. The ordered work list, **Later** previews, **Completed**, and **Earlier work** (superseded work and previous home contexts/Deals). Completed and Earlier work are collapsed initially; show their authorized counts. Opening a Step preserves context/back navigation.

Every row shows title/status, owner, due state, reason and source/status/as-of. Details add Why this is here, permitted citations/quotes, date derivation, document availability, completion and history. Every guide Step, gap and date proposal, including Confirmed content, displays:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

Show RULES' original verification badge plus live warnings, never a successor's status. Distinguish source effective date, last verified and input as-of; unknown dates say **Not on file**. Unsourced manual work says **Source: Not on file · Ask your agent or attorney**. Guard Document metadata/quotes separately; inaccessible/deleted sources say **Source document unavailable · Ask the household to share it**. Metadata-only records say **File: Not on file**; missing required forms say **Document: Not on file · Ask your <role> for the signed copy**. No upload control until DOCS supports it.

### Order and ownership

Keep open work before completed work. Within the open list: (1) past-due confirmed dates, (2) today's confirmed dates, (3) future confirmed dates ascending, (4) unresolved deadline proposals/anchors, (5) undated checklist work. Within equal groups use phase `pre_offer`, `under_contract`, `closing`, `post_close`, then the national order below or rule topic order from RULES' coverage list, then stable semantic key and Step ID. No urgency inference from a person's job or from AI. Gaps appear with their related phase/topic and also in the coverage summary; do not duplicate the same task in each section. Completed sort by completion time descending, then ID. Superseded/terminated history is never Next up. Post-closing work stays in Later until its Deal is closed; CORE still permits an explicit early completion.

Use CORE role/person ownership; show **Lender · Unassigned** without blocking completion. Rule owner defaults to `askRole`; map lender→financing, title/attorney→title, inspector→inspection, insurance→insurance, other→general for Step domain. Buyer/partner reassign through CORE; no first-professional autoassignment or generation overwrite. Before a Deal, lender/light work is role-owned only; ROOM owns future Plan-scoped participation.

### National starting checklist

National explanations are reviewed product data: stable ID/version, reason, linked source/short permitted excerpt, verified **2026-11-12**, default owner; CORE source is `manual` with URL/quote together. No runtime fetch. Revisions require replacement review. The primary sources below were opened for this spec; recheck substantive changes.

| Order / template | Title; owner; behavior and source |
| --- | --- |
| 1 · `buyer_agreement` | **Review the buyer agreement and agent pay**; buyer, general. Always available, including no agent. Explanation below; [NAR consumer guide](https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements). |
| 2 · `preapproval` | **Get pre-approved if you plan to borrow**; lender, financing. Applies to known noncash financing. Unknown financing produces its intake question; cash does not produce a loan task. Ask the lender about borrowing and use its portal for underwriting paperwork. [CFPB mortgage shopping](https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/). |
| 3 · `cash_to_close` | **Understand cash to close**; buyer, general. Discuss the down payment, closing costs and any agreed credits with the lender/title company. [CFPB Loan Estimate explainer](https://www.consumerfinance.gov/owning-a-home/loan-estimate/). No percentage, rate, exemption or amount is invented; COST later supplies its separately labeled estimate. Until then **Estimate: Not on file · Ask your lender or title company**. |
| 4 · `assistance` | **Ask about homebuyer assistance**; buyer, general. Ask the lender about state housing-finance-agency programs; [CFPB mortgage shopping](https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/). Official program links/criteria come from COST/reviewed packs; unavailable ones say **Programs: Not on file · Ask your lender**. First-time status never establishes eligibility. |
| 5 · `title_contact` | **Verify your title or closing contact early**; buyer, general. Establish a trusted contact and phone number independently, before instructions arrive; [CFPB closing-scam guidance](https://www.consumerfinance.gov/archive/blog/mortgage-closing-scams-how-protect-yourself-and-your-closing-funds/). This is a checklist acknowledgment, not a verified-contact badge. DOCS owns contact verification storage, confirm-by-phone before a wire, changed-instructions checks and wire-document handling. PLAN stores no bank/account/routing numbers or wire instructions. |

State/local pre-offer tasks follow these under the common ordering. National explanations do not substitute for state-specific requirements: retain both, label their authority separately, and cross-link by topic rather than merging unrelated pins. Pack effects with `phase=post_close` have a **Later: after closing** preview before a Deal exists. Always include **Check homestead filing after closing** in that preview; with no usable rule say **Filing rule and date: Not on file · Ask your tax collector or title company**. It is not yet a CORE Step or a universal eligibility/deadline claim. Once a Deal exists, its corresponding work is Deal-scoped; confirmed closed dates/annual rules can date it. No hard-coded March 1 or state-specific filing branch.

## Household facts intake (RLT-44)

**About your purchase** is a short, optional form with **Save facts** and **Save and continue** (same write; continue opens the list). Every boolean has Yes / No / Not sure; Not sure stores unknown, never false. Financing has the RULES enum plus Not sure. No fact is required to view or finish a Step. Keep entered fields after errors. Show **Not on file · Ask your <role>** beside unknown values, with source and as-of beside known values. No progress score, credit/approval prediction or demographic questionnaire.

| Input | Storage/evaluation contract; who to ask |
| --- | --- |
| Financing; first-time buyer; home to sell | CORE `financing_type`, `first_time_buyer`, `home_to_sell` map to RULES `household.financing`, `household.firstTimeBuyer`, `household.homeToSell`; lender, lender, agent respectively. Do not apply a state's first-time/exemption definition from this general answer. |
| Preferred move date | Optional date-only planning preference, household-only. Label **Your target, not a contract deadline**. Never maps to `events.closing` or dates Steps automatically. |
| Primary residence | Optional `household.primaryResidence`; ask lender. |
| HOA; condominium; private well; septic | Separate optional home-scoped booleans for the selected saved home; RULES `home.hoa`, `home.condo`, `home.well`, `home.septic`. Ask agent for HOA/condo, inspector for well/septic. No home selected: explain that these answers belong to a home and defer these fields. |
| Location | Read-only resolved state/county/subdivision/place/district context and Census source/date. Never a state/county/municipality input, postal-city inference or duplicate geocoder. RULES' geographic selectors decide which legal unit applies. |
| Other national/declared facts | Show only when relevant `unknown.missing` or calculator questions need them, using RULES labels/types/bounds/askRole. Units/property type require explicit household confirmation, not a listing-derived assertion. Optional marriage/domestic-partner fact is asked only for a relevant title question and may be left unknown; never collect spouse identity or ownership shares. |

RULES owns fact keys, types, declaration compatibility and provenance values. Render `terms.*`, `events.*`, `money.*`, `taxAttestations.*` generically from the selected pack declarations; no TypeScript registry for a state's option, inspection or financing period. Preserve zero and false. Before contract, label declared event answers as reported dates for planning; they never prove signing or create a Deal. Validate dates, integer cents, enum values and max lengths with RULES on the server. Unknown or undeclared submitted keys fail validation without echoing their values. Transaction facts are scoped to the home context before contract and to the exact Deal after it; they do not travel to another home/contract. Only DEAL's explicit signed-contract confirmation can populate the authoritative Deal effective date; a P1 answer never creates a Deal or mutates `deals.effective_on`.

### Storage, sources and confirmation

Extend CORE's `plans.facts` JSON with a validated optional `intake` object (`schemaVersion:1`, integer `revision`, nullable `contextHomeId`, nullable `targetMoveOn`, `household`, `homes`, `deals`). Key household values by national fact key; homes by saved-home UUID **and normalized address key**, Deals by Deal UUID. Each Deal entry also captures the matched signed-address key and validated jurisdiction DTO/resolution date on first generation; later home edits cannot replace it. Each scoped fact map holds RULES `FactValue` envelopes (`value, provenance, asOf`) plus recorder metadata: nullable `recordedByUserId`, and optional professional confirmation below. Validate size ≤128 KiB before writes; reject an oversized patch with **Too much saved intake data. Clear unused answers before saving more.** Never truncate. Preserve other CORE JSON keys and unknown newer namespaces during sparse, locked patches.

For the three CORE household primitives, keep the primitive and its intake envelope synchronized in one write; on disagreement, treat the input as unknown and request confirmation rather than selecting convenient provenance. Preexisting scalar values without metadata display **Source/as-of: Not on file** and are not promoted to confirmed engine inputs until a household adult saves them. CORE's old Plan-wide `hoa_or_condo`, `well`, `septic` cannot identify a home: retain them for compatibility, offer reconfirmation for the selected home, and never copy them to every home. `hoa_or_condo` never proves either separate boolean. No new legacy JSON CHECK or old-role change is needed.

An ordinary Save is `household_confirmed`, displayed **Entered by <household member> · As of <date>**. The authenticated actor and server time supply recorder/asOf; the client cannot choose an actor or a provenance enum. Changing a previously professional/document-confirmed value through ordinary intake downgrades it to household-confirmed. Clearing it removes current evidence; it does not turn a previous answer into false.

**Record professional confirmation** is a separate buyer/partner action: choose the value, relevant professional role, date of confirmation (not future), and acknowledge **I confirmed this answer with this professional**. No professional account is required. Store `professional_confirmed` with the chosen role, `confirmedOn`, and actual household recorder/server-recorded time; display **Professional confirmation reported by <household member> · <role> · <confirmation date>**. This records the household's report, never an attestation that an authenticated professional clicked. Permit title/attorney for exemption attestations and property time-zone choices, and the declared askRole for other facts; no generic “make confirmed” checkbox. An unknown tax attestation stays unknown; an eligible/ineligible value requires this action and RULES' validation. No automatic eligibility judgment. This follows RULES' professional-confirmed input contract while preserving CORE's household-only fact editing.

`document_confirmed` is accepted only from DEAL/DOCS' guarded confirmation adapter with a same-scope Document reference and locator, never from a client-selected badge or an upload timestamp. `census` comes only from CORE's current validated context with its resolution time. Record Census dataset vintage separately where available; resolution time is the input's as-of, not a claim about boundary vintage. PROP's modeled/Likely water, parcel, tax and school data remain PROP facts; they cannot silently confirm well/septic, HOA, first-time status or an exemption.

Raw fact values/recorder metadata are household-only. Professional Step explanations say **Based on confirmed purchase facts**, without serializing the raw map/target dates. Applicable Steps and their public rule conditions can imply an answer (including financing or a title-related household circumstance); they are shareable under CORE's Step matrix. Do not promise secrecy of those implications. Before saving intake, state **Your answers shape steps that invited professionals can see. A step may reveal which circumstances apply. Leave an answer Not sure if you do not want it used.** No additional fact-value access is granted. Never publish these inputs in PROP, join demographics, score/route buyers or send them to RULES AI. Guard source Documents separately. Store no cached names/emails; TRUST erasure must clear JSON recorder identifiers alongside CORE attribution.

## Generate and refresh the Plan (RLT-45)

### Evaluation and persistence

CORE `ensurePlan` supplies the enduring Plan and repairs older searches. First buyer/partner visit and successful intake/context changes synchronously generate with the deterministic engine and local database, without outbound I/O. Later household reads repair interrupted generation idempotently. Agent reads show existing work/warnings and **The household can refresh this Plan**; they do not gain household writes.

Evaluate current confirmed facts/context against accumulated releases and live RULES checks/status/readiness. Pass only national/current-pack keys; retain other historical answers. Selection as-of is server property-local date, or explicitly labeled UTC if zone unknown, never a contract/receipt date. Reuse RULES for applicability, version selection, arithmetic and allocation.

Before a Deal, materialize only `pre_offer` task/period proposals and their missing-fact questions. Resolve each `unknown.ruleId/version` to its immutable rule to determine phase; use returned question arrays, not prose parsing. Exclude exact later-phase unknown/calculation questions from residual `gaps` in the pre-offer task list; later-phase proposals/questions go in Later previews. Topic/local coverage gaps remain visible. With a Deal, materialize its `under_contract`, `closing` and `post_close` work; enduring pre-offer work stays separate. Evaluate readiness against the full pack, not this phase-filtered view.

| Engine output | PLAN result |
| --- | --- |
| Matched `task` | One Step with the effect label, rule reason/statement, owner mapping above, pinned source through `toCoreSource`, and phase. `requiredDocumentCode` gives document guidance, not upload/access authority. |
| Matched `period` | One Step whose persisted `title` is the first 199 Unicode characters of the statement plus an ellipsis if it exceeds 200; retain the full statement in `reason`/baseline, owner mapping, pinned source and RULES convention. Store a proposed date separately from `due_on` until explicitly confirmed. |
| `fact`, `fee`, `tax` | Cited context in Step details or links to COST, not a task claiming a payment, eligibility or legal duty. Fee review tasks come from explicit task/period effects. Do not display a partial tax sum as a total; reuse RULES/COST gap and estimate semantics. |
| `unknown` / calculation questions | One deduplicated Ask Step per missing key in that context, with declared label/askRole and **Not on file**. Completing the Ask Step does not supply a fact; an unresolved question remains in the coverage summary. |
| Coverage gaps / conflicts | Visible gap/Ask work, including the exact **Local rule not on file: ask your title company** for unresolved local requirements. A conflict never chooses a winner or zero cost. |

`plan_step_origins` is a new one-to-one companion to CORE Steps, not another Step status model. Fields: `step_id` PK/FK cascade, indexed `plan_id` FK cascade, immutable `context_key` (`household`, `home:<uuid>:<address-key>`, or `deal:<uuid>`), `origin_kind` (`national`, `rule`, `gap`), `semantic_key`, `origin_version` nullable, `phase`, `input_hash`, `baseline` JSON, nullable `superseded_at`, nullable `superseded_by_step_id` FK SET NULL, timestamps. Unique `(plan_id, context_key, semantic_key)` for nonsuperseded origins. Validate Step/Plan/Deal relationships under CORE's transaction lock; no foreign reference can grant access. Manual Steps without an origin are preserved and labeled Household step.

The baseline contains only generated Step fields, minimal relevant fact envelopes, proposed RULES convention/date, template verification date, and original proposal hash; it supports change comparison and source/as-of display. It is private server data, not serialized wholesale to professionals. `origin_version` is national-template version or canonical rule version; actual rule identity/version and primary quote remain in CORE's source columns. Additional citations resolve from the exact RULES version. Never write fake `state_rule` provenance for a national/gap template. A gap without evidence uses a manual source with null URL/quote and explicit Not on file copy.

Semantic keys: national template ID; rule ID (not version); missing-key question `fact:<key>`; coverage gap `gap:<SHA-256 of exact engine gap text>`. Preserve the engine's current string gap API: render residual strings verbatim, deduplicate exact matches, and do not parse prose into legal policy. Exclude an identical question already represented from `unknown`/calculation questions. Input hashes cover relevant fact values/provenance, address context, pack content/status/check revisions and selection date, not names or raw documents. Same proposals yield no duplicate Steps/events, including concurrent requests. If a proposal's `replacesRuleIds` names an existing nonsuperseded origin in this context, hold it for review rather than auto-creating it. Review connected replacement groups together: splits create multiple successors, merges create one successor for multiple predecessors. On acceptance, supersede predecessors first, then insert successors under the unique origin constraint. If an identical successor already exists, reuse it without changing status/date/assignment/completion; reject a different successor hash as stale. Keep old/new Step ID arrays in the review event; `superseded_by_step_id` points to the sole successor, or is null for a split/no successor. Never deduplicate by text similarity.

### Changes and what cannot change silently

Synchronization adds newly applicable/gap Steps and refreshes warnings; it **never edits/deletes existing Steps**, including scope, owner, text, pin/quote, dates/convention, attachments, status or completion. Old work remains visible with **Review: facts changed**, **Rule updated**, **No longer applies to the current answers**, or **Address changed**.

**Review Plan changes** shows the triggering change and old/proposed fields side by side. Buyer/partner may **Keep existing step** or **Replace with proposed step**; an inapplicable Step offers **Keep for follow-up** or **Move to earlier work**. Keeping records the reviewed proposal hash to avoid repeating an identical prompt; new fact/source/status changes show again, and Needs re-check/Retired/Not on file warnings cannot be dismissed. Replacement creates a new Step and marks the old origin superseded atomically. A newly inserted Step starts `todo`; completion never carries from its predecessor. A reused identical successor retains its own existing work. Preserve the household's current title/reason/owner/assignment by default where compatible, show any proposed changes and require explicit field selection to adopt them. Validate retained assignment against current CORE access. Attachments/document grants never copy automatically. Old pin, quote, edits and completion stay on the old Step. A newly calculated date requires its own explicit confirmation even during replacement. No automatic change of NOTIFY's scheduled reminders; emit the accepted-change event for NOTIFY to consume under its future policy.

| Trigger | Required behavior |
| --- | --- |
| Financing/first-time/other household fact | Save and reevaluate the displayed context; mark other generated contexts for refresh on their next household visit. Keep existing Step IDs/pins/completions; cash never erases a completed preapproval. No network fan-out. |
| Property answer or selected home | Evaluate that home/address context only. Reuse household national work; never copy home-specific completion to a different home. Other homes' work is in Earlier work with its own context; switching back restores it. |
| Address edit, old-code edit, home deletion | Mask stale geography immediately through CORE. Existing home-context work gets Address changed/Home no longer saved and retains history; create current gaps and new applicable work on the next household synchronization. Do not relabel old Steps as belonging to the new address. |
| New rule/calendar/source/status, passage of effective date | Reevaluate on next read; live warnings appear immediately for every old pin, including completed and terminated history. A stale selected version gives a gap, never fallback to an older version. Replacement requires household acceptance; no background rewrite. |
| Signed-contract confirmation | CORE creates the Deal, not an offer status or PLAN. Its actual home and effective date override the pre-contract selector for the active view. Generate new Deal-scoped work, preserving enduring checklist work; do not move/copy pre-contract Steps or their grants/completion. |
| Close/terminate/new Deal | Closed Deal retains its post-closing work under CORE. Terminated work is read-only history and not actionable. New Deal has independent Steps/inputs, even for the same home; no automatic completion/date/participant reuse. |

If a current address changed since a Deal's signed snapshot, PLAN must not use the edited home's new geography to regenerate that Deal. Keep its pinned work and show **Contract property details need confirmation · Ask your agent or attorney**; DEAL owns correction. On first Deal generation capture its validated jurisdiction/input context; if no current context matches the signed snapshot, produce gaps until confirmed. A deleted home never destroys the Deal's address snapshot/history. No live listing status, receipt upload time or preferred move date supplies a legal event.

### No pack, partial pack, and readiness

| Condition | Screen and generation behavior |
| --- | --- |
| No home/state yet | National checklist plus **State and local steps: Not on file · Choose a saved home; ask your agent or title company to confirm its location**. No county typing or nationwide legal deadline. |
| No imported pack, fixture-only, unchecked/retired/stale selected content | Keep national work, existing household work and explicit RULES topic/local gaps. **State guidance: Not on file · Ask your agent or attorney**. No synthetic rules, fallback to old versions, or hidden missing topics. |
| Imported pack, incomplete readiness | Default is no new state guidance until RULES permits this search/state; show **State guide not ready · Some steps are not on file** and who to ask. Existing Steps remain readable with current warnings. |
| RULES private-use exception | Only `RULES_PRIVATE_USE_ENABLED` for the RULES-admin-owned search, exactly as RULES defines. Checked nonfixture AI-drafted/Confirmed proposals may generate while broader readiness is incomplete; badges, gaps and notice stay visible. It never opens another household or signup. |
| State ready but local coverage/geo/zone missing | Generate eligible state work and explicit local/unknown-date gaps; never call local data complete or zero. Successful Census non-place uses RULES' known `not_in_place`; unavailable/partial/stale place is not a known absence. |

Readiness gates new guidance, never workspace access/completion. Missing keys/private-use flag never hide old Steps. Today's unchecked imports correctly yield fallback work; Plan requests invoke no providers or admin confirmation.

## Timeline and dates

P1 displays the enduring checklist and any authorized CORE Deal data that already exists; it does not ship contract extraction. Once DEAL starts an `under_contract` Deal, the same Plan leads with its dated work; undated pre-contract work follows under **Before-contract work still open**. A household can expand past closed/terminated Deals; their steps and sources stay scoped to those attempts. With no active Deal, lead with the checklist and show accessible closed-Deal **After closing** work separately. Deal-only professionals never see the enduring checklist or another attempt.

| Due state | Display and behavior |
| --- | --- |
| No deadline intended | **No due date**. A target move date is shown only in About your purchase. |
| A rule needs an unresolved event, term, zone or calendar | **Due date: Not on file · Confirm <label> with your <askRole>**. Show the missing inputs/derivation; never assume receipt=upload or business=weekdays. |
| Calculator returns a date but household has not confirmed | **Proposed <full date> · Confirm with your <askRole>**; not a confirmed deadline or overdue item. Buyer/partner's **Confirm date** shows inputs, citation, count/roll/cutoff and saves only after explicit confirmation. |
| Confirmed calculated/date-from-document deadline | Render CORE `due_on` as a calendar date, with **Confirmed by <actor> · <date>**, original source and derivation. No UTC conversion of the date. A permitted document-derived date shows its clause/page only to authorized readers. |
| Existing `due_on` without confirmation/source metadata | Retain/display the date with **Date confirmation: Not on file · Ask your <role>**. Do not invent a confirmer or confirmed urgency; household can confirm explicitly. |
| Household manually sets a date | **Household-set date**, with setter/as-of and optional explanation; do not convert it into a statutory or extracted deadline. Replacing a calculated date preserves old derivation in the history, clears its operative counting fields, and requires explicit confirmation. |

Use RULES `toCoreFields` for confirmed calculated dates, not new arithmetic. Proposed fields can retain the convention with `due_on=null`. Day-count fields are all present or all null per CORE; resolve declared integer lengths, preserve `counts_from_on`, and map `events.contractEffective` to `contract_effective`. Annual rules keep `period_days`, `day_basis`, `counts_from_key` **all null**, with annual descriptor/anchor in the versioned convention. Never encode an annual date as 365 days. Absolute dates bypass arithmetic but keep their own confirmed source.

Details state anchor date, direction, include/exclude anchor, calendar/business basis, exact calendar ID/version and holiday coverage, rolling policy, and cutoff/property time zone when supplied. Missing calendar year, receipt, precision, split-county time zone or ambiguous/nonexistent DST cutoff yields no computed date plus RULES' Ask task. Do not repair it with the viewer's time zone or a universal holiday calendar.

Always show the full date including year. If a cutoff exists, show local time and IANA property zone, including the offset for that date; keep RULES' UTC instant only for ordering/NOTIFY, never instead of `due_on`. No cutoff means **Time of day: Not on file · Ask your <role>** for a deadline; never invent 11:59 p.m. For date-only Steps, Due today/Past due compares calendar dates in the property zone, or explicitly labeled UTC when zone is unknown; no countdown then. With a valid cutoff, past due begins after its confirmed instant. Text says **Past due in the Plan · Confirm status with your <role>**, never “Your right has expired.” Editing facts or importing calendars does not recalculate confirmed dates silently.

Every date confirmation/edit records who supplied it, when, source/locator, and old/new date and convention in private Step history. Date confirmation does not complete its Step, authorize a contract interpretation or prove filing/payment. Only NOTIFY schedules/sends reminders; no email/push/calendar sync ships here.

## Completion and collaboration (RLT-46)

Use CORE's matrix/guards/error codes/revocation/transitions. Buyer/partner complete any household/professional Step in permitted nonterminated scopes; professionals complete only personally assigned work. Lender `F ∪ O` visibility is not completion authority. Family, removed/wrong-scope users and signed-out visitors receive no Step payload/counts; role ownership alone grants no access.

The main action is **Mark done**. For a household adult finishing a professional-owned Step, open a confirmation form:

- **You're marking a step owned by <role/name> done.**
- Required **What was completed?** note, trimmed plain text 1–1,000 characters. Help: **Visible to people who can see this step. Do not include bank details, underwriting paperwork or private document text.**
- Confirm button **Mark done myself**; cancel preserves the Step. Household-owned/self-assigned professional completion may add an optional note.

In one CORE-authorized transaction, write `done`, `completed_at` (server time), `completed_by_user_id` (actual session actor) and the completion event/note. Preserve owner/person assignment; never attribute the click to the named professional. Show **Marked done by <household member> for <role> · <date/time>**, with the note; a later assigned professional sees the same history if CORE grants access then. This acknowledges recorded work, not a payment, signature, review of legal rights, or a verified professional action. No professional account, agent invitation, document upload or fee is a prerequisite.

Reopen clears current completion fields/erasure marker under CORE, preserving events/notes and returning the row to order. Retry cannot rewrite actor/time or duplicate history; races return CORE's transition error or **This step changed. Reload before saving**. Removal clears unfinished assignment, retaining completion history. Terminated work is read-only; closed-Deal work remains actionable.

Provide the same Step detail/control component on `/deals/[dealId]/steps`, outside `/s/*`, for authorized Deal-only participants. Resolve the Deal's search on the server, then call CORE's Deal/Step guards before projecting summary or rows. This minimal task surface does not implement ROOM's invite flow. Light roles see only their assigned Steps and CORE's minimal summary; lender sees `F ∪ O`; counts, history and sources are filtered the same way. No search chrome/member list/facts/other homes leak. A participant with no visible Steps sees only an empty assigned-work state if CORE permits summary access; otherwise not-found. This allows RLT-46 tests to exercise all roles using internal invite-backed fixtures while real onboarding remains ROOM's work.

### Buyer agreement (RLT-47)

Always show the national explanation beside any separate pinned state task. NAR is association guidance, **not a universal state statute**; state timing/exceptions require an eligible pack with authority/dates. Otherwise show **State buyer-agreement rule: Not on file · Ask your agent or attorney**. The issue's MD/TX claims are not pack evidence.

Public explanation (original paraphrase of the [NAR consumer guide](https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements), checked 2026-11-12):

> A buyer agreement describes the agent's services and pay. Services, duration and compensation are negotiable; compensation is not set by law. NAR describes written agreements before an agent-led in-person or virtual tour, with exceptions for visiting an open house independently or discussing services. State rules can differ.
>
> Your agreement describes your payment responsibility. You may negotiate seller or seller-agent payment, but it is not guaranteed. Ask how any contribution affects what you owe. Read the amount or rate and when payment is due; realti does not calculate an obligation from this explanation.

**Ask your agent** opens a local question panel, with **Copy questions**, no automatic message:

> What services and homes does this cover? How long does it last? Is it exclusive? What is the pay and when is it due? Who pays if the seller contributes nothing? How can we change or end it?

With no agent, add **Ask an agent about services and pay; ask an attorney about terms you do not understand.** No directory, lead routing, referral link or invitation requirement. The Step can be marked done after review/discussion, with or without a stored agreement. Completion never means signed, enforceable, legally sufficient, or zero balance due. **Signed copy: Not on file · Ask your agent for a copy** stays separate until DOCS records an available, guarded file. No form text, signature flow, commission default or personalized clause interpretation.

## Phone, accessibility, and request behavior

Use existing tokens and `lib/copy/plan.ts`; national templates are reviewed data. Phone is one column in the screen order above; no horizontal timeline or drag-only action. Desktop retains that order. Metadata/source quotes wrap at 320 CSS px and 200% zoom.

Use headings/lists, fact definition lists, machine-readable `time` values, text status alongside color, 44×44 CSS px action targets, labeled Not sure choices and grouped fieldsets. All selection, intake, source, change-review, date, completion/reopen and copy actions work by keyboard. Errors identify/focus the field and preserve input. Dialogs trap/restore focus and Escape cancels. Announce saves/completion politely, preserve focus when a completed row moves, respect reduced motion, and show finite loading, empty, retry, stale-update and pending-submit states. Failed writes never claim success.

After `npm ci`, read installed Next **16.4.6** guides: `01-app/01-getting-started/06-fetching-data.md`, `15-route-handlers.md`, `02-guides/caching-without-cache-components.md` (request deduplication), `03-api-reference/04-functions/after.md`. Use authenticated dynamic Server Components, narrow client controls and guarded Server Actions. Commands reauthorize; after commit revalidate Plan/Step routes and refresh authoritative DTOs. Only request-local React `cache()` may deduplicate reads: no shared auth/facts/participant cache or Better Auth cookie cache, preserving CI's immediate revocation.

Generation/accepted changes/events are awaited and atomic, never `after()` work: that callback runs after errors/redirects too and is not durable storage. No new Route Handler, cron, queue, polling or `maxDuration` change. PROP owns home lookup scheduling; PLAN reads persisted context.

## Events and privacy

Add `plan_events`: UUID PK, `plan_id` FK cascade, nullable `step_id` FK cascade, nullable `deal_id` FK cascade, nullable actor user FK SET NULL, actor role snapshot, erasure marker, event name, validated typed JSON payload, server UTC timestamp, nullable mutation UUID. Unique `(plan_id, mutation_id)` when present. One primary event per mutation carries that UUID; any generated child events have null mutation_id and a typed `causedByEventId` referencing the primary event. A retry returns the recorded primary result without rerunning side effects. No cross-scope links; indexes `(plan_id,created_at,id)` and `(step_id,created_at,id)`. New events are append-only through commands; TRUST may redact/erase under its later policy. This is household work history, not an analytics feed or a document-access-log promise.

| Event | Stored history |
| --- | --- |
| `plan.facts_saved`, `plan.context_changed` | Changed key names/scopes, provenance kind, confirmation-reported marker when applicable, input revision and context identifiers; no full old/new household answers or public analytics. |
| `plan.steps_generated` | Created Step IDs, origin/proposal hashes, context and rule/template versions; only when something was created. |
| `plan.change_reviewed` | Keep/replace/earlier-work choice, reviewed proposal hash, old/new Step IDs and pinned versions. Old Step itself retains the original text/evidence. |
| `step.date_confirmed`, `step.date_changed`, `step.assignment_changed`, `step.edited` | Changed fields, source references and old/new Step date/convention or assignment values; no arbitrary document text. Household text edits remain private to the Step's authorized readers. |
| `step.started`, `step.reset`, `step.completed`, `step.reopened` | Previous/next status, actual actor, time, completion note if supplied; history retains prior completion when reopened. |

Install the Step event hook at CORE's command boundary in RLT-46, so later callers cannot bypass history. Event and mutation commit together; failure rolls back both. Check mutation deduplication under the Plan lock before revision checks, then reject a stale new mutation; use intake revision and a hash of the current Step fields as the respective edit tokens. Legacy unchanged commands/rows remain readable with **Earlier history: Not on file**; never fabricate events from current timestamps. No event for no-op/repeated synchronization, merely viewing a Step, copying questions or a derived warning on every page read. RULES owns its source/status events; CORE/ROOM own Deal/participant lifecycle events rather than duplicate emitters here.

Plan-wide facts/context/generation history is household-only. Professionals see permitted Step history/notes through current `requireStepAccess`, minimal attribution and separately guarded Document references, without raw IDs/emails, facts, baselines or hashes. Counts obey the same filtering. Historical participation never grants access after removal/reinvite.

Extend `logEvent`'s union **and payload constructor/types** for these event names plus `plan.failed`, fixed messages, opaque IDs, numeric revision/count/duration and rule/template versions. Retain `authz.denied`. Exclude notes/answers/dates/addresses/document text/query URLs/emails/provider bodies; follow CI's allowlisted diagnostics. No analytics or paid-monitoring dependency.

## Verification and PR plan

Suites name `docs/specs/plan.md`; every implementation PR starts with its named failing test, verified red. Use Vitest/PGlite, fake clocks/check projections and local Playwright/axe fixtures, never Neon, real mail or live providers. Fail unexpected network traffic; all optional paid keys stay absent. Synthetic RULES fixtures never enter shared storage.

| PR / issue and dependencies | Changes | Failing test first and proof | Schema step | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-44 — Household facts intake.** Approved RLT-7; CORE **RLT-34/34b**; RULES **RLT-36/36a**; merged RLT-35 context. | Plan facts validation/sparse locked commands, provenance/confirmation reports/scoping; intake form and minimal Plan navigation; events. | `tests/plans/intake.test.ts`: “unknown is not false and home answers never cross address contexts”. Cover legacy metadata/combined HOA, generic declarations, zero/false, provenance spoof/downgrade, reported professional confirmation, stale/concurrent saves, disclosure notice and no raw facts in professional/PROP DTOs. UI: zero homes/no pack, family/direct-action denial. | New `plan_events`; application JSON extension only. Generate migration/reviewed new-statement apply script; preserve CORE CHECKs/legacy writes. | Review/OK/apply SQL before consumers; manual deployment. No service/key setup. |
| **RLT-45 — Generate and review the Plan.** RLT-44, CORE **RLT-34**, RULES **RLT-36 + RLT-104/36b**. Evidence: **RLT-37**; usable live guidance: RLT-38 checks and RLT-40 presentation/private-use. Fallback works before them. | Generation/read/review, origins, national templates, Plan/timeline, readiness/gaps, proposed/confirmed dates, homestead preview/Deal work. | `tests/plans/generation.test.ts`: “changed facts add work without changing a pinned or completed Step”. Cover no/unchecked/unready/private/partial coverage, phases, old pins and stale versions, split/merge/reused successor uniqueness, long titles, address/Deal isolation, idempotency/stale review, accepted replacements. Dates: holidays/rolling, missing receipt/year/zone, DST, annual three-null fields, no automatic due_on. UI: order/provenance/gaps, phone/keyboard/axe, absent keys/agent, terminal Deals. | New `plan_step_origins`; reuse CORE dates and 44 events. Generate migration/reviewed apply script; no RULES schema/convention change. | Review/OK/apply SQL. Optional existing RULES private-use flag; reviewed owner pack import/confirmation only. No new spend/provider. |
| **RLT-46 — Complete any Step.** RLT-45 and CORE **RLT-34**; ROOM retains onboarding. | Completion/reopen/note dialogs, atomic command event hook/history, scoped `/deals/[dealId]/steps` surface. | `tests/plans/completion.test.ts`: “partner completes an unassigned professional Step with a note and the actual actor”. Assert every CORE role, read-vs-complete authority, note validation/retry/races/reopen, later professional visibility/removal/reinvite/terminal state. UI: input/focus/error preservation; direct URL/count/history/source leaks denied. | None; CORE completion fields and 44 events. | Normal manual deployment only; household completion requires no professional account/payment. |
| **RLT-47 — Buyer agreement and agent pay.** RLT-45/46; state proposals consume RULES including RLT-37 evidence. | National explanation/source data, separate state rule/gap, local question/copy panel and no-agent path. | `tests/ui/plan-buyer-agreement.spec.ts`: “no-agent household can review pay and complete without implying signature”. Check source/date/notice, NAR vs state authority, missing rule/file, no commission default/automated message, keyboard/copy feedback. | None. | None beyond normal deployment; copy is decided here. |

Keep the four existing outcome issues; no split is needed. Require the then-current `test` workflow (unit/typecheck/lint/Playwright plus CI's build/production/concurrency lanes when merged) and `/review` with no open issues. Schema rows generate/check SQL and test fresh/pre-change PGlite plus legacy writes; prove races using separate disposable Postgres sessions, not single-session PGlite. Rebase generated metadata after concurrent schema work.

Production and beta share one Neon database with **no Drizzle migrations table**. New tables/nullable additions only. Owner reviews/approves and applies **only the new statements** using an idempotent one-off script with shape checks and bounded timeouts; never `npm run db:migrate`, historical replay, startup migration or automatic data backfill. App rollback leaves additive schema/data intact. Merging deploys nothing; only the owner deploys production manually.

This RLT-7 change is docs only and edits only this file. Approval precedes product code; the implementation commands are future work (`/execute-plan docs/specs/plan.md` or `/implement` for one approved row). The documentation PR stays open for Claude to review/merge after the unchanged `test` workflow passes. No shared database, deployment, Vercel setting, service account or paid API is touched. PLAN adds no paid source/provider: **default incremental spend $0**, with no tier upgrade required.

## Open questions for the owner

None.
