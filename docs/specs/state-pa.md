# Pennsylvania state guide

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes implementation. |
| **Spec path** | `docs/specs/state-pa.md` |
| **Product** | realti |
| **Tracking** | [RLT-6](https://linear.app/jongodb/issue/RLT-6), P1 PA; outcomes RLT-41, RLT-42, RLT-43 |
| **Depends on** | [Product vision](product-vision.md), [CORE](deal-model.md), [RULES](state-rules.md), [PROP](property-facts.md), [CI](ci-hardening.md). Their entities, authorization, source lifecycle, calculators and rollout contracts remain authoritative. |
| **Amends** | RULES coverage with the optional generic localTopics field specified below; implemented only in RULES 36c. |
| **Scope** | Reviewed Pennsylvania pack data, local transfer-tax and resale requirements, coverage inventory and readiness evidence. PLAN displays and generated Steps, DEAL contract intake, COST assistance/estimates and PROP enrichment remain their projects. |

## Problem

Pennsylvania is the first state used for the owner's purchase. Statewide duties, negotiated contract periods and municipal requirements need different evidence. A postal city cannot identify a taxing municipality; a typical PAR term cannot establish a household's deadline; a missing municipality cannot mean no tax or no inspection.

This spec defines what goes in the PA pack and what remains visibly unknown. It does not claim that a PA pack is already loaded, checked, Confirmed or ready for public launch. PA readiness alone cannot open public signup: the vision also requires MD, NC and the LAUNCH gates.

## Existing interfaces and decisions

At `12259a6` (2026-11-12), schema tables for CORE/RULES exist. `lib/plans/` and `lib/deals/` are absent; `lib/authz.ts` still checks search memberships. Use CORE's RLT-34b rows for pending commands/guards. `lib/state-rules/` implements strict declarations, evaluation/calculation and import. `lib/jurisdictions/` and home detail supply current Census facts; `/s/[searchId]` remains a home list. RLT-54's pending panel follows PROP, not a legal-clearance view.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Use `data/state-packs/PA/<release>.json`, schemaVersion 1, through RULES' existing loader. | Principle 11: adding PA changes data, never an evaluator switch, route, enum or PA-specific deadline calculator. |
| Keep all contract Steps undated in P1; DEAL writes signed-contract dates in P2. | Negotiated members-only terms cannot establish a shared-pack deadline. |
| Keep the independent check before confirmation, including human-authored candidates. | Drafting off must not become a route around RULES' accuracy gate. |
| Cover every saved PA home, plus every active Deal's property. | A saved home remains household work until removed; no guessed shortlist or owner-city assumption. |
| Keep transfer-tax components separate and joint liability in cited explanatory copy. | A buyer/seller estimate split cannot express the government's right to collect the whole tax from either party. |
| Use generic per-scope topic coverage and ordinary disclosure tasks for U&O. | Statewide disclosure coverage must not hide an unresearched municipality; Principle 11 requires the fix in RULES. |
| Keep localTopics optional and preserve omitted fields through storage and hashing. | Existing packs retain their behavior and immutable identity without database migration. |
| Treat Philadelphia homestead separately and show municipal-source conflicts explicitly. | Statewide examples cannot override local exceptions or contradictory evidence. |
| Review state tax/exclusions against current statutes and enforce the applicable local tax cap in data tests. | Regulation dates and older family lists cannot override statutes or municipal taxing authority. |
| Version the flood-notice task against the law date and official posting evidence. | Act 74's commencement and its posted-information trigger are separate conditions. |
| Use cited topic facts or limited not-applicable records, without filler Ask Steps. | Coverage must say what the pack actually establishes. |

## Pack contract and observable behavior

Use RULES' envelope plus the optional coverage.localTopics extension in RULES 36c below. Initial candidate: state PA, release 1, schemaVersion 1, fixtureOnly false, new rule versions 1. Later additions use new releases/immutable versions. Import resets status to AI-drafted and reviewer/lastVerifiedAt to null. This research grants no confirmation or snapshot evidence.

Show explanation, owner, source/permitted quote, effective basis, last verification and RULES status/warnings. Always show **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Missing facts: **Not on file** plus whom to ask. Unknown effective dates permit explanation only, not operative rates/deadlines; retrieval is not effectiveness.

CORE controls Step access/ownership/completion, including household completion without professional adoption. Assign no person automatically. Family's PROP visibility grants no Plan/Deal access. Public evidence contains no people, private documents, demographics, crime or scores. `title` renders **title company**; legal judgments go to an attorney.

### Statewide rule inventory (RLT-41)

All rows use scope `{state:"PA"}` unless stated, `effectiveAt:"as_of"`, and task effect unless specified. Prefix every ID below with `PA.`. Conjoin conditions with state scope; `stage` means `terms.stage`. Default topic/phase/askRole is **periods / under_contract / agent**. Every task/period also requires stage matching phase unless its row explicitly lists stages; fact context is stage-independent. Unqualified conditions are terms.* except primaryResidence/financing (household.*) and county (home.countyFips). Labels are original product copy. Document codes identify forms, never embed them or require their use for every purchase.

| ID / overrides | Applies when | Action / evidence |
| --- | --- | --- |
| `agency.consumer-notice` / buyer_agreement, pre_offer | stage pre_offer; licenseeInvolved true | Review the Consumer Notice at the initial interview; distinguish it from an agency contract [A1]. |
| `agency.buyer-agreement` / buyer_agreement, pre_offer | stage pre_offer; agentRelationship considering/represented | Review services, pay, duration, exclusivity, termination and conflicts (§35.331(a)(6)); code BAC [A2]. Distinguish PA law/exceptions, MLS policy and actual agreement. No statewide before-every-showing assertion. |
| `contract.review` | stage under_contract | Confirm signed form/edition, dates, elections and addenda; code ASR [A2,C1]. |
| `contract.inspection` | inspectionEnabled true | Confirm inspection completion, delivery/notice deadline and inspector scheduling [C1]. |
| `contract.inspection-response` | inspectionResponseEnabled true | Respond to inspection results by your contract's deadline; ask your agent what your contract allows [C1]. No shared response or negotiation structure is assumed. |
| `contract.mortgage-commitment` / lender | financing conventional/fha/va/usda/other; mortgageCommitmentEnabled true | Confirm commitment deadline and remaining conditions; commitment is not funding [C2]. |
| `contract.appraisal` | appraisalEnabled true | Confirm contingency deadline/notices with agent and appraisal timing with lender; a loan alone does not establish the contingency [C1]. |
| `contract.deposit-delivery` | depositDeliveryRequired true | Ask your agent what deposit delivery your contract requires and when. [A3] supports the separate broker escrow duty, not a buyer delivery deadline. No payment handling. |
| `escrow.verify` | brokerHoldsDeposit true | Confirm receipt/deposit timing: next business day after office receipt, with the check-pending-acceptance exception requiring written permission from both buyer and seller [A3]. |
| `contract.title-order` / title | titleOrderRequired true | Confirm who orders title and the deadline; review exceptions/liens [C2]. No default seven days. |
| `disclosure.regime` / disclosure, pre_offer, attorney | all PA homes | **fact** disclosure_regime disclosure, with scope/exception caveat [D1]. |
| `disclosure.review` / disclosure, pre_offer | sellerDisclosureApplies true | Review signed disclosure before signing, missing answers/known defects and updates; code seller_disclosure [D1]. |
| `disclosure.flood-notice` / disclosure, pre_offer, attorney | sellerDisclosureApplies true; source-derived effective date as below | Ask the attorney to confirm that the flood-insurance notice accompanies or supplements the disclosure when §7305.2 applies [D5]. No contract date is generated. |
| `disclosure.scope` / disclosure, pre_offer, attorney | sellerDisclosureApplies false | Confirm the statutory exception and other disclosure duties [D1]. |
| `condo.resale` / disclosure, under_contract, attorney | home.condo true; condoResaleApplies true | Confirm complete declaration/bylaws/rules/certificate delivery and review window; code condo_resale_certificate [D2]. |
| `planned-community.resale` / disclosure, under_contract, attorney | home.hoa true; plannedCommunityResaleApplies true | Confirm complete package and review window separately; code planned_community_resale_certificate [D3]. Both regimes may apply in nested communities. |
| `settlement.prepare` / funding, closing, title | stage under_contract/closing | Confirm provider, settlement, funding, recording and possession; ask whether counsel is needed [C2]. No unsourced attorney-required or wet/dry fact. |
| `homestead.ask` / taxes, post_close, title | primaryResidence true; stage post_close | Ask assessor about homestead/farmstead application, approval and applicable tax year [H1,H2]. |
| `homestead.march` / periods, post_close, title | primaryResidence true; stage post_close; county is not 42101 | **annual period** March 1 after actual closing [H1,H2]. |
| `homestead.philadelphia` / periods, post_close, title | primaryResidence true; stage post_close; county scope 42101 | **task / gap:** Ask the City of Philadelphia about its selected filing deadline and applicable tax year [H2,H3]. The official City page/application remained 403 on 2026-11-26. Section 8584(b) defers to a governing-body-selected date, with December 1 as an upper bound, not proof of the actual City deadline. No annual descriptor or invented effective date until official evidence is available. Excludes the March row. |
| `tax.transfer` / taxes, closing, title | all PA homes | **tax** state component below [T12]; missing base/date is handled by the engine, not a nonexistent “known” condition. Uses its specified event selector. |
| `tax.liability` / taxes, closing, title | stage under_contract/closing | Confirm tax, exclusions and allocation; joint liability (§91.111(b)) differs from customary allocation (T3 §IV.C) and the signed contract [T2,T3]. |
| `uo.context` / disclosure, under_contract, title | resaleInspectionApplies true | Confirm certificate type and occupancy/compliance conditions [U1,U2]. Local rows establish applicability. |

`requiredDocumentCode` is null except the codes above; map them to CORE categories buyer_agreement, purchase_contract, disclosure, condo_package and hoa_package. No new Document type, upload or sharing behavior.

RLT-41's old description mentions 10 inspection days, five negotiation days and title ordered within seven days. They are not statutory defaults supplied here. PAR's readable October 18, 2019 article [P1] describes that historical form; it does not establish the signed edition today. No licensed clauses, line numbers, mirrors, snapshots or household copies enter pack evidence/model prompts.

### Declared transaction facts and dates

Use RULES' provenance/asOf wrappers and optional-input semantics. Labels are the meanings below; grouped keys are separately declared. Reuse national home/household facts; CORE hoa_or_condo cannot distinguish the regimes. No defaults.

| terms.* keys | Type/constraints | askRole / meaning |
| --- | --- | --- |
| stage | enum pre_offer, under_contract, closing, post_close | agent; confirmed lifecycle, not offer acknowledgement. |
| contractFormCode; contractEdition | enum ASR, other; text maxLength 80 | agent; identifier/edition only. |
| licenseeInvolved; brokerHoldsDeposit; depositDeliveryRequired; titleOrderRequired | boolean | agent; separate confirmed facts, not invite inference. |
| agentRelationship | enum none, considering, represented, transaction_licensee | agent; representation is not a workspace role. |
| inspectionEnabled; inspectionResponseEnabled; appraisalEnabled | boolean | agent; elected protections, not report/loan existence. |
| mortgageCommitmentEnabled | boolean | lender. |
| inspectionDays; inspectionResponseDays; appraisalDays; depositDeliveryDays; titleOrderDays | integer 0–3660 | agent; confirmed day counts only. |
| mortgageCommitmentDays | integer 0–3660 | lender; absent for absolute date. |
| sellerDisclosureApplies; condoResaleApplies; plannedCommunityResaleApplies | boolean | attorney; confirmed statutory scope/exceptions. |
| resaleInspectionApplies; useUnchanged | boolean | title; applicability/use, never inferred from PROP. |
| resaleCertificateKind | enum permanent, temporary_occupancy, temporary_access, none | title; actual issued type. |
| stateTransferBuyerBps; municipalTransferBuyerBps; schoolTransferBuyerBps | integer 0–10000 | title; independent shares; multiple components of one class need separate keys or a conflict gap. |

Declare money.stateTransferTaxable and money.localTransferTaxable: type money, min 0, max 9007199254740991 integer cents, title. Confirm statutory bases, never silently copy price/loan/OPA assessment. RLT-42 adds the exemption attestations below.

Each events.* key has type event, RULES' date/optional instant/zone shape and countsFromKey in parentheses:

| Event keys | askRole / meaning |
| --- | --- |
| contractEffective (contract_effective); contractAccepted (contract_accepted) | agent; separate effective date/acceptance. |
| inspectionPeriodEnds (inspection_period_ends); inspectionProposalDelivered (inspection_proposal_delivered) | agent; actual response anchor. |
| inspectionDue (inspection_due); inspectionResponseDue (inspection_response_due); appraisalDue (appraisal_due); depositDeliveryDue (deposit_delivery_due); titleOrderDue (title_order_due) | agent; absolute contractual dates. |
| mortgageCommitmentDue (mortgage_commitment_due) | lender; absolute commitment. |
| depositReceivedByBrokerOffice (deposit_received_by_broker_office) | agent; receipt at escrow-record office. |
| sellerDisclosureReceived (seller_disclosure_received) | agent; actual delivery/receipt. |
| condoPackageReceived (condo_package_received); plannedCommunityPackageReceived (planned_community_package_received) | attorney; complete package receipt, never upload. |
| conveyancePlanned (conveyance_planned); conveyance (conveyance); closingPlanned (closing_planned); closing (closing) | title; planned versus actual events. |
| localCertificateDue (local_certificate_due) | title; absolute local date, added by RLT-43. |

PLAN/DEAL use their generic confirmed-fact seam; no PA columns/global transaction registry or underwriting intake.

**Contract Steps have no dates in P1.** They are shared-pack review tasks/previews with due_on and all CORE day-count fields null, because their periods are negotiated in a members-only form. The declarations above reserve the terms/events for later intake; RLT-41 validates their types but ships no contract-date adapter or calculation. DEAL (P2) extracts/confirms the household's signed contract and writes due_on using RULES' convention/calculator with private Document provenance. Do not infer anchors, response structures, durations, cutoffs or calendars from a public article. Statutory homestead reminders remain separate from contract periods.

**Act 74 of 2026:** enacted 2026-10-22, effective **2026-12-21** (60 days), adds §§7305.1–7305.2 [D5]. The Insurance Department must post flood-risk, mitigation and insurance information; once posted in accordance with §7305.1, sellers must include the statutory flood-insurance notice with or in addition to their disclosure. The notice directs buyers to that information and explains that standard homeowners insurance generally excludes flooding. Do not reproduce PAR form text. The Commission's separate 18-month form-revision provision does not postpone the posted-information notice trigger.

RLT-41 must verify and record the official posting evidence, review before December 21, and prepare PA.disclosure.flood-notice with effectiveFrom equal to the later of 2026-12-21 and the evidenced posting date. If posting/date evidence is unknown, keep the notice row unchecked and show the disclosure gap; explanation may describe the future trigger but cannot assert an operative duty. Never infer posting from enactment or the news release. Test December 20 versus 21, posting before/after commencement, and absent posting evidence with a fake clock and registered-source snapshots. No household Boolean substitutes for public posting evidence.

The 2026-11-26 official Insurance-page retrieval did not establish a posting in accordance with §7305.1 or its date. The release-1 flood-notice candidate therefore keeps effectiveFrom null and remains unchecked; its askRole is attorney because the applicability/commencement question needs legal confirmation. A non-null date requires a cited, non-synthetic official Department posting and cannot precede 2026-12-21. The separate form-revision provision, a generic flood page or a page modification timestamp cannot supply that proof. Philadelphia likewise remains the City follow-up task in the inventory above while its actual selected deadline is not on file. Claude settled these in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse them.

Resale tasks explain **five days after certificate delivery or conveyance, whichever comes first**, including the pre-delivery period [D2,D3]. No calculated cancellation deadline: RULES anchorChoice cannot represent min(receipt + period, conveyance). Attorney confirms counting, scope, complete receipt and earlier conveyance; CORE/DEAL accepts a confirmed review date. Upload is never receipt.

Escrow stays a task until business-calendar/exception evidence exists; no synthetic calendar. Annual homestead reminders use events.closing, firstOccurrence on_or_after, roll none, cutoff/calendar null, zone property; CORE day-count fields all null. They are filing reminders, not eligibility/tax-year determinations or automatic reapplications. countyTimeZones lists PA county FIPS → America/New_York [G2]; unknown county/zone leaves dates unresolved.

The March reminder uses effectiveFrom 2012-07-05: Act 131 of 2012 amended §8584(b), effective immediately. This identifies the current wording, not the origin of the March 1 deadline. The amendment metadata was verified in the retrieved official §8584 bytes; no source-note text is reproduced in pack snapshots. A checked candidate with actual closing 2026-11-26 in county 42003 proposes 2027-03-01. County 42101 and missing-county cases do not; events.closingPlanned never substitutes for actual closing.

## RULES 36c: per-scope local topic coverage

This section amends RULES' coverage contract; the implementation belongs in RULES, not PA code. Add optional `coverage.localTopics: [{topic,scopeField}]`. topic uses the existing topic enum. scopeField is countyFips, countySubdivisionGeoid, placeGeoid, schoolDistrictGeoid, elementarySchoolDistrictGeoid, secondarySchoolDistrictGeoid or tractGeoid: the existing national jurisdiction identifiers. Reject duplicate pairs and unknown fields/values. Earlier PA releases retain `[{"topic":"disclosure","scopeField":"countySubdivisionGeoid"}]` unchanged. RLT-43 release 3 adds the optional display-only `label:"Resale inspection/certificate"` to that entry under the generic RULES contract; the label establishes no requirement or coverage.

For each declared pair, a statewide row is insufficient. Require a coverage.topics row and a referenced, current, checked rule for the topic whose scope includes the requested field at the household's exact value. All other scope qualifiers must match as well. Coverage does not require appliesWhen to be true: false or unknown transaction conditions, including contract stage, do not make a researched municipality uncovered. Evaluate those conditions separately when proposing Steps or asking for transaction facts. A stale, unchecked, retired or absent rule supplies no current checked coverage. A local not_applicable row also needs a matching cited explanation rule, as in Upper Merion's limited exception. Statewide not_applicable rows for unlisted topics retain existing behavior.

An unresolved required geographic identifier or absence of a qualifying local rule produces the ordinary local gap and Ask-title follow-up, with the declared topic; it blocks topic/state readiness. Census-confirmed placeStatus not_in_place means a place-scoped requirement has no target; unavailable is unknown, never non-membership. Evaluate every declared pair independently, so coverage at one district/field cannot cover another. Keep statewide guidance available alongside the local gap. Both evaluateRules and readiness use this same check; the coverage report is not a substitute evaluator.

For a local `not_applicable` row, “explanation rule” means a rule explaining the exception, with any authorityKind, including law or regulation. It must be referenced by that row's ruleIds and citations, have the same topic and exact declared locality with all other scope qualifiers matching, and be current and checked under the same eligibility as positive coverage. Its appliesWhen need not be true for coverage; the explanation remains a task when applicable, never silent clearance. An unreferenced, stale or different-municipality rule leaves a local gap; statewide not-applicable behavior for undeclared topics is unchanged. Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it.

Packs without localTopics behave exactly as today. Treat absence as an empty requirement list only while evaluating: do not materialize [] during parse, import, export or hashing. Existing release hashes/replays must remain unchanged. A field-bearing release has its own new immutable hash; never rewrite an older pack. PA must retain its declared pair in subsequent releases.

The current Zod coverage schema is strict and needs this additive optional field; the StatePack type follows it. Full pack JSON already lives in state_pack_releases.pack, and immutablePack/import/readImportedPacks preserve that object. Store/read the declaration there; existing rule_coverage topic rows hold their ordinary scope/evidence. No new SQL column, table, coverage kind or migration is needed. Update validation, evaluation, readiness, import/export and round-trip tests together. Deploy compatible RULES readers before the owner imports a field-bearing release: an older strict parser rejects that release. The owner controls deployment/import; this docs change does neither.

Coordinate with PLAN RLT-45a's structured Evaluation.gaps change under RLT-7: preserve the local gap's text, topic and title askRole without parsing prose. RLT-45a generates the owned gap Step; RLT-45b owns change review/date confirmation and RLT-45c the Plan UI. These are the reviewed splits of existing RLT-45; Claude creates their tracker issues after approval.

## Municipalities in use and coverage growth

RLT-42 adds owner-run, read-only `scripts/state-rules/coverage-report.ts`, generic with injected repository/clock. One snapshot includes every saved home, plus every under_contract Deal's property. Closed/terminated history pins remain but expand the set only while their home stays saved. A deleted active-Deal home is unresolved; postal snapshots cannot establish jurisdiction.

Deduplicate `(countyFips,countySubdivisionGeoid,placeGeoid,placeStatus,tractGeoid,districtKind,schoolDistrictGeoid)` from CORE's current address-key-aware Census DTO, retaining names/classifications/vintage/resolvedAt. Unified or a complete elementary/secondary pair follows CORE. PA uses subdivision, including FUNCSTAT F (Census “fictitious entity” filling its geographic hierarchy [G3]); no postal-city/CDP municipality inference. Stale/unresolved state/geography remains an unresolved candidate count.

The report consumes coverage.localTopics through RULES 36c and the same jurisdiction scopes used by taxCoverageGaps; it does not parse PA IDs or infer gaps from statewide rows. Keep placeStatus with nullable placeGeoid, and every current tract/district identifier, so no required tax scope disappears from deduplication. Output keys/names/counts and missing evidence only, no addresses or household/resource IDs. Do not commit household inventory. This task never queries Neon: **actual in-use municipalities are not yet measured**. Owner must cover measured tuples, including the owner's resolved saved-home tuple, with zero unresolved candidates before readiness; empty inventory cannot pass vacuously.

The report defaults to offline, not measured, even if DATABASE_URL is set. Only explicit `--read-db` with an explicit URL opens its repeatable-read, read-only snapshot. The owner runs that mode for the real inventory; agents use only isolated PGlite or their own disposable PostgreSQL. Its injected report date selects evidence inventory through the shared version selector; it invents no settlement date, taxable base or allocation and produces no price totals. The calculator retains its transaction-date and priced-line checks. A report's coverage-complete result is not a readiness attestation; readiness remains pending.

Public civic-address checks on 2026-11-12 through [G1] Public_AR_Current/Current_Current provide regression cases only:

| Civic address / municipality | County / subdivision | Unified district / place |
| --- | --- | --- |
| 1400 John F Kennedy Blvd, Philadelphia | 42101 / 4210160000 | 4218990 / 4260000 incorporated |
| 414 Grant St, Pittsburgh | 42003 / 4200361000 | 4219170 / 4261000 incorporated |
| 175 W Valley Forge Rd, Upper Merion | 42091 / 4209179136 | 4224480 / 4239736 King of Prussia CDP |
| 301 Iven Ave, Radnor | 42045 / 4204563264 | 4219920 / 4267264 St. Davids CDP |

PLAN/RULES compares current keys with coverage on authorized generation/read. RULES 36c makes new tuples expose local-topic gaps and block rules readiness; missing tax scopes reopen local_costs readiness. Report prioritizes uncovered then changed/overdue places. Research/review a new release, dry-run/import and confirm; no automatic source fetch/import or completion-time promise. RLT-39 invalidates changed dependencies. Removal may shrink current coverage, never delete versions or rewrite history.

## Transfer tax components (RLT-42)

PA.tax.transfer: componentId PA.state.transfer, basis money.stateTransferTaxable, rate 1/100 under **72 P.S. §8102-C** [T12]. Use effectiveFrom **2014-01-01** for the current statutory wording, established by Act 52 of 2013 §§25,44(1); this is not a claim that the 1% rate first began then. The 1988-09-10 date belongs to regulation §91.111, not the rate. All transfer components use effectiveAt `{eventKey:"events.closingPlanned"}` and matching effectiveDateEvent, group PA.transfer, mode add, no replacements. Label Estimated settlement date; actual-date recalculation requires explicit COST/DEAL confirmation. roundCents half_up is estimate rounding to verify with title/recorder. Missing base/date means no computed tax. Nonstandard consideration/new construction/multiple municipal parcels require title's base, not new CLR/build-cost arithmetic [T1].

Local IDs: `PA.municipality.<subdivisionGEOID>.transfer` and `PA.school.<districtKind>.<districtGEOID>.transfer`. Use state plus one subdivision/school selector, localTransferTaxable and independently evidenced rational rates. Municipality-dependent school rates need distinct IDs/disjoint municipality conditions. Never add a combined local total to its parts or duplicate a levy through place and subdivision.

| Verified example, not blanket coverage | Components / evidence |
| --- | --- |
| Philadelphia | State 1% + City 3.578% (3578/100000) = 4.578%, City effective 2025-07-01 [T5,T16]. $400k confirmed base → $4,000 + $14,312 = $18,312. Require authority for no additional school levy. |
| Pittsburgh / Pittsburgh school | Recorder: 1% state + 3% City + 1% school = 5%; $400k → $4k + $12k + $4k = $20k [T6,T7]. Residential recording transition 2020-02-01; verify individual component dates. |
| Pittsburgh / Baldwin-Whitehall school | 1% + 3% + 0.5% = 4.5% [T7]; verify district GEOID/date; no citywide Pittsburgh school assumption. |
| Shaler / Shaler Area | Recorder's example 1% + 0.5% + 0.5% = 2% [T6]; not a default elsewhere. |
| Radnor | County's 1.5% combined local [T8] leaves breakdown/dates unresolved. |

Pittsburgh Finance lists 2% City despite a 2026 update label [T9], conflicting with its recorder. Resolve enactments/current collector evidence before confirmation. Chicago Title's exception chart [T10] is secondary discovery only; absence from it never establishes 1% local. Retrieval/chart filenames do not establish effective dates. T4's payment-by-mail section still says 3.278%; cite the current rate history [T5] and City Code [T16], and flag that stale instruction rather than repeating it.

**Allocation:** joint and several liability under §91.111(b) [T2] cannot fit RULES' split-shaped liability: set liability null, not 50/50 statutory. Each tax explanation and PA.tax.liability says **Buyer and seller may each be liable for the full tax. The split estimates their allocation; it does not limit the collector's rights.** Where refund bulletin §IV.C [T3] and local evidence support customary 50/50 allocation, customarySplit is half each, remainder seller; otherwise null. Use the component's declared BPS key. A 25% negotiated municipal share affects only that line. Unknown allocation stays unpriced even with known tax.

**Exclusions:** RLT-41's state tax v1 is rate-only. RLT-42 adds a waiver-bearing version only after establishing the exclusion's effective basis; its effectiveFrom must cover every material provision, not inherit the regulation's 1988 date. Encode paStateFamilyTransfer only: enum taxAttestations.paStateFamilyTransfer eligible/ineligible/unknown, title; adjustment waive under **72 P.S. §8102-C.3(6), as amended by Act 85 of 2012** [T11]. Use that current statutory list, not §91.193(b)(6)'s older list. Attestation covers the statutory relationships, expressly including stepparents/stepchildren and a grandchild's spouse, plus the one-year subsequent-transfer rule; the separate estate exception is not presumed to be a family transfer. Act 85 §31(5) makes this amendment effective 2012-07-02. No inference from roles/names/owner records. Unknown shows ordinary tax plus possible unconfirmed reduction; firstTimeBuyer alone grants no waiver.

Succession, public/nonprofit parties, correctional deeds and other exclusions get the review task/links [T1,T11], no automatic adjustment. Excluded-party status does not exempt the other party automatically. Locals do not inherit state waivers: add paLocalFamilyTransfer/title attestation only where each local component's authority establishes it; otherwise **Local exemption: Not on file · Ask your title company**, with ordinary costs. Later exclusions require separate cited IDs; multiple eligible exemptions retain RULES conflicts.

**Local taxing authority:** LTEA §301.1 delegates transfer-tax power; §311(5) caps combined municipal/school tax at 1%, ordinarily divided equally when both levy it unless they agree to a different division within the cap [T13]. That division concerns taxing bodies, not the buyer/seller customary split. Record charter/authority evidence in coverage reason/citations; do not infer home-rule authority from LSADC or FUNCSTAT. Section 8101-D includes first-class-A school districts, including Pittsburgh's [T14]. Home-rule rate authority under 53 Pa.C.S. §2962(b) is not subject to the ordinary LTEA cap, subject to its statutory restrictions [T15]; Philadelphia's levy follows Code ch. 19-1400 [T16]. These exceptions require their own evidence, never a blanket exemption from review.

RLT-42's data-review test rejects a non-home-rule municipality whose combined LTEA municipal/school rate exceeds 1%. It accepts different municipal/school shares totaling at most 1% when their agreement is cited. An unknown authority or an unsupported over-cap rate fails review; evidenced home-rule/special statutory authority is checked under its own provision. Sum exact rational component rates, not rounded dollar estimates. This is PA pack data validation, not a PA branch in the national calculator.

**Coverage:** populate coverage.taxes at the engine's exact single-key scopes: state, county, subdivision, place if present, district(s), tract when present; transfer/recordation/excise for each. Cite explicit zero/no-additional-tax decisions. CDPs/tracts are not levies; recorder collection is not county tax. Incorporated-place zero means no additional place component, not no subdivision levy. Only Census not_in_place permits absent place; unavailable stays unknown. COST recording service fees are not tax-zero assertions. Unestablished zero/source/date/breakdown stays a gap. Show **Known costs subtotal** with missing lines, never full cash to close. PA supplies data/fixtures, not COST UI.

## Point-of-sale requirements and Steps (RLT-43)

For each in-use subdivision/municipal authority, check ordinance plus official resale instructions. Distinguish sale, use change, new construction, rental licensing and sewer/well/septic tests. Silence/no form/clean PROP records never proves no requirement. No statewide-list or suburban-prevalence claim.

Use `PA.municipality.<GEOID>.resale-check`, disclosure / under_contract / title, task effect, effectiveAt as_of. With RULES 36c, each covered subdivision has a coverage.topics disclosure row at that exact scope listing its matching local ruleIds/citations; the statewide row cannot satisfy this declaration. State requirement, property/use conditions, official application and responsible party; ask title to confirm seller inspection/certificate before settlement. Conditions use national propertyType/units and terms.useUnchanged; unknowns ask. Report describes requirement/conditions from cited statements; absent/unusable local coverage is Not on file. Limited not-required explanations are tasks, not clearance. Source/date gaps block complete coverage.

| Verified example / source | Treatment |
| --- | --- |
| Philadelphia [U3] | Property Sales Certification is a sale records/zoning/violation certification; distinguish resale inspection and business U&O Tax. PROP cannot prove clearance. No fee/processing promise. |
| Upper Merion [U4] | Not-required explanation only for single_family and useUnchanged true. Other/unknown inputs ask title/code enforcement; commercial forms do not establish residential obligations. |
| Radnor [U5] | Official indexed transfer-inspection instructions, direct fetch 403: candidate only until permitted evidence is available. Check repair-before-release wording against state law. |

Required-inspection municipalities also get cited `...resale-certificate` (confirm issued type/occupancy limits) and `...resale-repairs` (temporary_occupancy or temporary_access: confirm repair/reinspection/compliance with municipality/attorney). Confirmed events.localCertificateDue may date work; do not approximate twelve months as 365 days. Use CORE disclosure documents only if DOCS supports intake; no new type.

Act 133 [U1] applies only where a municipality requires inspection; preserve section 3(f) pre-purchase court-violation and 3(g) blight-denial exceptions and permit obligations. Within the captured statutory framework, no violations → ordinary certificate; non-substantial → temporary occupancy; substantial → temporary access. It prohibits the stated municipal escrow/bond conditions for certificate issuance and provides a twelve-month compliance framework/possible longer agreement, not a 365-day deadline or unconditional issuance promise. Act 93 of 2024 [U2], effective 2024-12-01, changes definitions including municipal authorities/existing occupants. Cite current amendments together. Officials classify certificates; attorney resolves conflicts. Never infer new-occupant permission, lawful settlement or buyer repair liability. Store no tenant data.

No fee effect without current amount/applicability/effective evidence and COST integration. Missing fee asks title; this is not Realti spend. No applications, purchases or messages to officials.

### Uncovered municipality

PLAN proposes one open **Local rule not on file: ask your title company.** Step per property context, listing Transfer tax, Resale inspection/certificate or both. Use validated `coverageCauses` from RULES, including other missing national tax kinds when applicable, never parsed gap/source text. The title and semantic key stay unchanged as the cause set changes. Refresh and explicit review follow PLAN 45b; completed work is never silently rewritten or duplicated. Retain known state guidance, known geographic/rate sources/dates and a Known costs subtotal. Unresolved geography says **Municipality: Not on file · Ask your title company to confirm local taxes and resale requirements.** No neighboring/postal/CDP fallback.

Household can record advice/complete manual work through CORE without confirming shared coverage/readiness. PLAN owns idempotent generation. Later coverage proposes new work, never auto-completes/deletes gap Steps or rewrites history.

## Drafting, confirmation and readiness

Reuse RULES' pipeline:

1. Register permitted public evidence through rights/robots/redirect gates. ASR/BAC/mirrors stay denied even if indexed. PAR articles/Chicago Title chart are research links until snapshot/quotation permission is recorded; readable is not licensed.
2. Author manually with drafting off or use the approved one-rule drafter. Validate declarations/quotes/hashes/scopes/numbers/dates; export a pack PR with pending readiness. No household/listing/private contract payloads.
3. RLT-38 independently checks exact candidate/evidence hashes; owner reviews/explicitly confirms each loaded version. File status, merge/import, correction or successful check alone cannot confirm.
4. **Drafting off works:** manual candidates/research/fixtures/dry-run need no model/key. Approved checking can confirm human-authored rules. With checking also off, candidates remain unchecked/ineligible for new guidance/readiness; CORE manual work/national gaps still work. No manual passing-check bypass.
5. No live drafting/checking before owner budget/no-retention approval and RULES flags/keys/reservations. Budgets zero by default; no calls on reads/build/import/tests/CI. Initial intervals: laws 90 days, local tax/U&O 30, homestead/program links 90, plus July 1 minimum. Review announced effective dates before arrival. RLT-39 handles changed/overdue sources/pinned warnings.

Use existing eight readiness entries, each with actual owner reviewer/date/evidence:

| Key | PA gate |
| --- | --- |
| rules | Required state/local rules checked, Confirmed/current; complete topics, permitted evidence. Transaction unknowns may ask; missing rules cannot be certified away. |
| local_costs | Owner report measures actual set, no unresolved candidates, complete sourced/effective components/zeros and no conflicts. |
| assistance | COST programs check; [PHFA assistance](https://www.phfa.org/programs/assistance/) verified 2026-11-12. PA reference only, no duplicate programs/amounts/eligibility logic. |
| enrichment | PROP national behavior works without adapters; record actual optional registration or none. Only this entry may be not-applicable. |
| mls | Documented licensed PA route/coverage from MLS project. |
| comps | Chosen source with geographic/license coverage; public deeds do not prove complete comps. |
| legal | LEGAL PA licensing/advice/source-rights notes and launch review; Confirmed does not mean counsel reviewed. |
| buyer_agreement | Agency rows Confirmed; law/exceptions, MLS policy and actual terms distinguished. |

coverage.topics includes every RULES topic, with no PA.context filler Steps. The inventory covers buyer_agreement, periods, disclosure, taxes and funding. Add the following reviewed context records; they do not certify the household's rights or produce empty Ask work:

| Topic | Data and cited scope |
| --- | --- |
| attorney_review | State-scoped not_applicable for an automatic shared-pack attorney-review deadline. Contractual review terms are outside P1 date generation, under the written-agreement framework [A2] and provider-specific closing arrangements [C2]. This record does not assert that a household never needs counsel or may ignore a signed review clause. |
| option_due_diligence | State-scoped not_applicable for an automatic shared-pack option/due-diligence period or seller fee. Negotiated inspection terms remain the contract tasks [C1,A2]; do not turn them into a state-imposed option fee or window. |
| property_regime | PA.property-regime.context, fact property_regime other, citing 23 Pa.C.S. §§3501–3502 [D4]. General marital-property/equitable-division context only, never a determination of title/shares for this household. |
| sale_prices | PA.sale-prices.context, fact sale_price_publication available, scoped to {state:"PA",countyFips:"42003"} (Allegheny), citing its official public sales catalog [S1]. Public sale records exist; this is not complete statewide coverage, a comp/valuation or permission to use owner fields. Give sale_prices topic coverage only this county; other counties remain Not on file until sourced coverage is added. COST/MLS/DATA still establish actual geographic/source coverage. |

The property_regime fact uses state scope; sale_prices uses the county scope above. Both use effectiveAt as_of and unknown effectiveFrom until established; explanatory context only. The owner confirms their evidence and the limited not_applicable decisions through RULES.

Private use keeps RULES' checked-guidance/single-owner-search flag and CORE scope. PA readiness cannot open signup or bypass MD/NC/LAUNCH; missing keys/budget preserve gaps/manual work.

## Evidence register

Checked 2026-11-12 unless marked unavailable. Links identify research sources/locators, not preapproved ingest permissions. Future packs pin permitted snapshots, exact supporting quotes and actual retrieved/verified timestamps. No fabricated quote/hash/page/effective date. An unchanged government page with no enactment date is useful explanatory evidence but cannot make a rate operative. Dates below identify provisions actually established, not a blanket current-version start for a whole chapter.

| Key | Primary public source / verified scope |
| --- | --- |
| A1 | [49 Pa. Code §35.336](https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/049/chapter35/s35.336.html): Consumer Notice; 2008-12-15 amendment, 2009-06-15 transition. |
| A2 | [§35.281](https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/049/chapter35/s35.281.html&d=reduce) and [§35.331](https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/049/chapter35/s35.331.html): written agreements/exceptions/pay/conflicts; effective 2002-03-30. |
| A3 | [§35.324](https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/049/chapter35/s35.324.html&d=reduce): receipt/exception/acceptance anchors; effective 1989-02-25. |
| C1 | [CFPB inspection guidance](https://www.consumerfinance.gov/owning-a-home/close/schedule-a-home-inspection/): contract contingencies, negotiation and appraisal distinction; no PAR defaults. |
| C2 | [CFPB closing providers](https://www.consumerfinance.gov/owning-a-home/close/shop-for-title-insurance-and-other-closing-services/): title services, contract closing dates and provider/state variation; [lender requests](https://www.consumerfinance.gov/owning-a-home/close/submit-documents-and-answer-requests-from-the-lender/): confirm requirements with lender. No PA attorney-mandate conclusion. |
| D1 | [68 Pa.C.S. Chapter 73](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/68/00.073..HTM), §§7302–7308, 7311, 7313: scope, known defects, delivery and updates; chapter effective 2001-12-20. Act 74 commencement/posting is separately specified in D5. |
| D2 | [§3407](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/68/00.034.007.000..HTM), (d), Act 191 of 2004; effective 2005-01-29. |
| D3 | [§5407](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/68/00.054.007.000..HTM), (d), Act 189 of 2004; effective 2005-01-29. |
| D4 | [23 Pa.C.S. §3501](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/23/00.035.001.000..HTM) and [§3502](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/23/00.035.002.000..HTM): marital-property definitions and equitable division; context only, no household title determination. |
| D5 | [Act 74 of 2026 enactment](https://www.palegis.us/statutes/unconsolidated/law-information?ActNum=0074.&SessInd=0&SessYr=2026&plPageNum=0612) and [HB 1704 PN 2385 §§3–5](https://www.palegis.us/legislation/bills/text/HTM/2025/0/HB1704/PN2385), enacted text: 60-day commencement on 2026-12-21, posted-information trigger and separate 18-month form revision. |
| H1 | [DCED homestead/farmstead explanation](https://dced.pa.gov/local-government/property-tax-relief-homestead-exclusion/), Filing Deadline: preceding March 1 and county assessment application; no guaranteed exclusion. |
| H2 | [53 Pa.C.S. §8584](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/53/00.085.084.000..HTM), (a),(b): assessor decides; March 1 with first-class-city exception. Official palegis viewer bytes retrieved 2026-11-26 identify Act 131 of 2012's immediately effective July 5 amendment to (b),(c), establishing the March candidate's current-wording basis, not the deadline's origin. |
| H3 | [Philadelphia Homestead Exemption](https://www.phila.gov/services/payments-assistance-taxes/taxes/property-and-real-estate-taxes/get-real-estate-tax-relief/get-the-homestead-exemption/) and [2026 City application](https://www.phila.gov/media/20251107115558/Philadelphia-Homestead-Exemption-2026-application-English-updated.pdf): earlier December 1 research context, but both official retrievals remained 403 on 2026-11-26. The actual City-selected deadline/effective date is not established by §8584(b)'s upper bound. Keep Ask the City of Philadelphia, no annual descriptor or invented historical date, until official evidence is recorded. |
| T1 | [PA Revenue realty transfer tax](https://www.pa.gov/agencies/revenue/resources/tax-types-and-information/realty-transfer-tax): 1%, liability, local collection/exemptions. |
| T2 | [61 Pa. Code §91.111](https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/061/chapter91/s91.111.html&d=reduce), (a),(b); source note effective 1988-09-10. |
| T3 | [PA Revenue RTT Bulletin 2022-01](https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/taxlawpoliciesbulletinsnotices/taxbulletins/rtt/documents/rtt_bulletin_2022-01.pdf), §IV.C: customary equal division and contractual allocation; statutory joint liability itself is cited to T2 §91.111(b). |
| T4 | [Philadelphia realty transfer tax](https://www.phila.gov/services/payments-assistance-taxes/taxes/property-and-real-estate-taxes/realty-transfer-tax/): current-rate header and allocation explanation; payment-by-mail text still says 3.278%. Use T5/T16 for the rate, not that stale instruction. |
| T5 | [Philadelphia tax rate history](https://www.phila.gov/departments/department-of-revenue/forms-documents/regulations-rulings/tax-rate-history/), Real Estate Transfer Tax: 3.578% from 2025-07-01. Replaces the supplied notice PDF, which returns 403. |
| T6 | [Allegheny recorder transfer taxes](https://www.alleghenycounty.us/Services/Property-Assessments-and-Real-Estate/Realty-Transfer-Taxes): collector examples and 2020 recording transition. |
| T7 | [Allegheny local tax rates](https://www.alleghenycounty.us/Services/Property-Assessments-and-Real-Estate/Realty-Transfer-Taxes/Local-Tax-Rates): municipal/school columns, both Pittsburgh districts. |
| T8 | [Delaware County transfer taxes](https://www.delcopa.gov/recorder-deeds/transfer-taxes): combined local rates; parts/dates incomplete. |
| T9 | [Pittsburgh Finance taxes](https://www.pittsburghpa.gov/City-Government/Finance-Budget/Taxes): conflicting City rate, unresolved. |
| T10 | [Chicago Title variations, 2026-01-21](https://philadelphiancs.ctic.com/CTNCSPhiladelphia/media/images/CLT-PA-Transfer-Tax-Variations-01-21-26_1.pdf), one-page secondary local-total checklist only. |
| T11 | [72 P.S. §8102-C.3(6)](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1971/0/0002..HTM#19710002u1102-C.3s) and [Act 85 of 2012 §§10,31](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2012/0/0085..HTM): current family list, including step relationships/grandchild spouses, effective 2012-07-02; older regulation is not the eligibility list. |
| T12 | [72 P.S. §8102-C](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1971/0/0002..HTM#19710002u1102-Cs), 1% state tax; [Act 52 of 2013 §§25,44(1)](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2013/0/0052..HTM) makes current wording effective 2014-01-01. |
| T13 | [Local Tax Enabling Act §§301.1,311(5)](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1965/0/0511..HTM): taxing power, combined 1% limit and municipal/school division. |
| T14 | [72 P.S. §8101-D](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1971/0/0002..HTM#19710002u1101-Ds): local authority including first-class-A school districts; check its stated limits. |
| T15 | [53 Pa.C.S. §2962(b)](https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/53/00.029.062.000..HTM): home-rule rate authority and restrictions. |
| T16 | [Philadelphia Code ch. 19-1400](https://codelibrary.amlegal.com/codes/philadelphia/latest/philadelphia_pa/0-0-0-298210), especially §19-1403; [City Bill 250211 text](https://phila.legistar.com/ViewReport.ashx?GID=30&GUID=2D649201-B4A9-4DD8-B637-C74C76050B99&ID=6112246&M=R&N=Text&Title=Legislation+Text) and T5 corroborate the 2025 rate. |
| S1 | [Allegheny County Property Sale Transactions](https://data.wprdc.org/en/dataset/real-estate-sales), official county catalog: recorded sale data since 2013, validation codes and incompleteness caveat. Link/context only here, no owner data or comps ingestion. |
| U1 | [Act 133 of 2016](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2016/0/0133..HTM), definitions/§§2.1–3; effective 2017-01-02; exclude deleted text. |
| U2 | [Act 93 of 2024](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2024/0/0093..HTM), definitions/compliance changes and 60-day effective clause. Check the [Act 99 amendment history](https://www.palegis.us/statutes/unconsolidated/law-information?sessYr=2000&sessInd=0&actNum=99) for intervening amendments before confirming current consolidated guidance. |
| U3 | [Philadelphia Property Sales Certification](https://www.phila.gov/services/permits-violations-licenses/get-a-certificate/get-a-property-sales-certification/): sale certification. |
| U4 | [Upper Merion residential procedures](https://www.umtownship.org/178/Residential-Permits-Procedures-Documents), limited unchanged-use exception; effective date unstated. |
| U5 | [Radnor real estate transfers](https://www.radnor.com/government/departments/engineering/real-estate-transfers): indexed text checked/direct 403; not import evidence. |
| G1 | [Census Geocoder documentation](https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html); four public civic-address checks above, no household addresses. |
| G2 | [DOT uniform time](https://www.transportation.gov/regulations/time-act), [49 CFR §71.4](https://www.ecfr.gov/current/title-49/subtitle-A/part-71/section-71.4): Eastern geography; IANA America/New_York, not fixed offset. |
| G3 | [Census functional status glossary](https://www.census.gov/library/reference/code-lists/functional-status-codes.html): F means fictitious entity created to fill the hierarchy; the observed Philadelphia/Pittsburgh subdivision code is not proof of consolidated or home-rule government. |
| P1 | [PAR Inspection Contingency Review](https://www.parealtors.org/blog/inspection-contingency-review/), Desiree Brougher, **2019-10-18**, readable public historical commentary, not current ASR text. Supplied [U&O article](https://www.parealtors.org/?p=38087) returns **404**; use U1–U5. [ASR](https://www.parealtors.org/standard-forms/standard-agreement-for-the-sale-of-real-estate/) and [BAC](https://www.parealtors.org/standard-forms/buyer-agency-contract/) catalogs remain form identifiers only; no members-only text/edition inspected or reproduced. |

## Verification and PR plan

Suites use `describe("docs/specs/state-pa.md", ...)`, named failing test first, then implementation and no open /review issues. Vitest/PGlite/fake clock/source/AI and synthetic households only; small permitted evidence excerpts, synthetic packs fixtureOnly. No live network/Neon/model calls in CI. Run unchanged test workflow and additional CI-hardening lanes actually merged at implementation time.

| PR / dependencies | Changes | Failing test first / proof | Schema | Owner action |
| --- | --- | --- | --- | --- |
| **RULES 36c: per-scope local topic coverage.** After RLT-36/36a and RLT-104/36b. Coordinate with PLAN RLT-45a. Claude creates its Linear issue after this spec merges. | Add optional localTopics validation and the shared evaluator/readiness check; preserve the field through JSON import/export. Update RULES documentation in that implementation PR. | In the state-rules suite naming docs/specs/state-rules.md, first fail **“A covered municipality stays covered before contract.”** Use a synthetic MD fixture with a checked, current local rule whose under_contract condition is false at pre_offer: coverage remains complete, without proposing the inapplicable task. Also prove statewide disclosure cannot cover an unresearched municipality. Test unknown transaction conditions without a local-coverage gap, a different municipality, missing geography, known non-place and a stale rule. Prove an absent field keeps legacy results and hashes unchanged; prove import/export retains the optional declaration. | None. Existing release JSON stores it; no DDL. | Deploy compatible readers before reviewing the field-bearing pack dry-run/import; normal deployment remains manual. |
| **RLT-41: Statewide pack.** RULES RLT-36 (36a), RLT-104 (36b), RLT-37 ingestion and RLT-38 checks/review. | Inventory, declarations, timezones, topic context, pending readiness and evidence fixtures. Verify Act 74 posting evidence and prepare the dated flood-notice version. Existing import/review; no PA evaluator. | **“PA candidate loads with drafting off and cannot claim confirmation.”** Prove import resets status and checking plus owner confirmation remain required. **“P1 contract Steps remain undated”** validates declarations and null due_on/day-count fields, with no 10/5/7 prefill or contract-date adapters. Fake-clock flood tests cover December 20/21, posting before/after commencement and absent posting evidence. Check both-party escrow consent, complete resale receipts and earlier conveyance, March versus Philadelphia December reminders, unknown facts, licensed-text exclusion and pinned history. | None; prerequisite scripts separate. | Review rights, data and dry-run; explicitly import, check and confirm. Merge alone completes no outcome. Live calls require the existing budget/privacy approval. |
| **RLT-42: In-use tax coverage.** RLT-41, RLT-35 Census and RLT-34a/b commands (schema split RLT-103). | Generic read-only inventory and release containing actual local components, zeros and exclusions. No COST UI. | **“Every in-use municipality and district has cited tax coverage or an explicit gap.”** Include every saved home regardless of status and active Deal property; test closed-history and deleted-home boundaries. Preserve placeStatus, placeGeoid, tract and district keys in the privacy-safe report. **“An unsupported non-home-rule combined local rate above 1% fails review.”** Check cited alternative shares within the cap, exact component totals and evidenced special authority. Check both Pittsburgh districts, no duplicate levy, source conflicts, missing dates/bases/zeros, component-only allocation versus joint liability, current statutory step-family exclusions, no first-time waiver, local tax surviving a state waiver and conflicting exclusions. | None. | Run private report and resolve the actual set, conflicts and evidence. Review dry-run, import and confirm; attest local_costs only after coverage is complete. |
| **RLT-43: Local resale tasks.** RULES 36c and RLT-41/42; RLT-37/38; RLT-39 freshness and RLT-40 DTO; CORE RLT-34b; RLT-7 PLAN rows RLT-45a (generation/gaps), RLT-45b (change review), RLT-45c (UI) and RLT-46 completion. | Release covering actual municipal requirements and exceptions; report checks and existing PLAN presentation. No PROP panel or scraper. | **“An uncovered PA municipality gets an owned local-rule Ask Step.”** Prove statewide disclosure cannot hide missing U&O coverage, tax and resale gaps share one follow-up, known costs remain a subtotal and repeated generation is idempotent. Verify household completion without professional adoption and existing access guards. Distinguish Philadelphia certification, Upper Merion's conditional exception, Radnor's inaccessible/conflicting evidence and temporary certificate types. Assert source/date/status notices and pinned history. Run PLAN fixture Playwright checks on phone layouts, keyboard access, axe and household roles. | None; existing Steps and source pins. | Review, import, check and confirm actual municipal evidence. Rules readiness includes U&O; owner deploys manually. |
| **RLT-115: Residential customary payers.** After RLT-41; RULES import/evidence/check/review support. | A new immutable PA release only when cited residential conventions add custom closing tasks; otherwise explicit [] payer gaps without task rules or a new release; references-only data/cost-payers/PA.json using COST's closed category list. No COST UI or calculator. | Suites name this spec and cash-to-close.md; first fail **“Every COST line has a cited residential custom or an explicit [] payer gap.”** Strict complete category map, no amounts/payer policy, valid same-state custom-authority closing task refs, actual permitted custom quotes versus definitions-only/facts-only gaps, no invented split/recipient inference, old releases byte-identical, normal unchecked import lifecycle. Full gate and offline import/report. | None. Existing rule envelope and task effect. | Review the line-by-line customs/gaps table, source rights and dry-run; explicitly import, check and confirm through RULES. Mostly gaps is valid; no readiness or in-use inventory claim. |

Pure pack/fixture review may precede integrations; outcome completion waits for required proof/confirmation. RLT-36/104/37 and RLT-38–40 are dependencies, not duplicated work. Do not implement CORE commands or assume RLT-54 code. RLT-41/42/43 retain their existing outcomes; RLT-115 adds only the customary-payer data dependency for COST. RULES 36c is a separate prerequisite; Claude creates its issue after this spec merges. RLT-43 waits for 36c and the named RLT-45 splits, not an unspecified future PLAN integration.

No DDL here. Production/beta share Neon without a migration table. Any later prerequisite's additive tables/nullable columns require generated `npm run db:generate` SQL and owner-approved new-statement-only one-off application; **never db:migrate, real-DB tests or automatic import**. This docs PR changes only this file and stays open for Claude; repository verification applies without any workflow or billing changes. It authorizes no account, paid call, Vercel setting or deployment. Owner alone deploys production.

## Open questions for the owner

- **Existing RULES spend/privacy approval:** recommend live drafting/checking off until RULES' budget and verified no-retention path are approved; public research/manual candidates cost $0. The free-tier allowances, workload estimates and ceilings remain in [RULES' cost assumptions](state-rules.md#cost-assumptions-and-recommendation); PA adds no budget, upgrade or top-up.
- **Public-source reuse/legal review:** recommend LEGAL confirm permitted capture/quotation for the Code site's reproduction notice and PAR/third-party materials before ingestion; use permitted government-hosted law or leave affected rules as gaps meanwhile. No license purchase or assumption that a public URL grants republication rights.


### RLT-42 source access decision

Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it. Targeted plain GETs may use an official government-linked code or legislation host, recording the government referral, target URL, status and raw SHA-256, observing robots and access terms. Philadelphia's City Council Legistar system and certified Bill 250211 are approved sources; missing or blocked referral receipts remain explicit evidence limitations. Official Census publications may establish public geographic identifiers, never taxing authority. Quote only short enacted text, excluding vendor annotations and editorial/history notes, with rights pending owner review before import. Blocked sources, conflicting rates and missing component commencement dates remain cited Ask tasks, not operative rates or zero assertions.


### RLT-43 coverage-cause decision

Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it. The generic optional local-topic label and bounded, sorted coverageCauses metadata supply the shared Ask reason without changing coverage eligibility or old pack hashes. State and local source gaps remain Not on file; current Act 133/93 scope, exceptions and permits govern. No unconditional issuance, occupancy or settlement claim is made, and temporary access grants no new-occupant permission. Twelve months is explanatory only.
