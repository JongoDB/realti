# North Carolina state guide

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes implementation. |
| **Spec path** | `docs/specs/state-nc.md` |
| **Tracking** | [RLT-17](https://linear.app/jongodb/issue/RLT-17), P3 NC; outcomes RLT-75, RLT-76, RLT-77. |
| **Depends on** | [Vision](product-vision.md), Principles 7, 8, 10–12; [CORE](deal-model.md), [RULES](state-rules.md), [PA](state-pa.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PROP](property-facts.md), [DEAL](deal-timeline.md), [DOCS](documents.md), [ROOM](deal-room.md), [OFFER](offer-options.md), [CI](ci-hardening.md). |
| **Scope** | NC data and optional adapters. Reuse PA and upstream ownership; no new state engine or screens. |

## Problem

North Carolina adds due diligence money paid to the seller, contract timing, disclosure windows and attorney closing to the same household workspace. A signed form's edition matters. An agency proposal is not law; a parcel service is not a sale-price source; a tax stamp implies a range rather than an exact price.

Research checked **2026-11-12** grants no import/check/confirmation or readiness. RLT-75 requires actual Confirmed rules; public launch retains all vision gates.

## Existing interfaces and decisions

At **4d42d65**, CORE/RULES/PROP storage and Census/facts modules exist; Plan/Deal commands are pending. Read `feature/rlt-34-deal-commands` **a0f0871** ([PR #15](https://github.com/JongoDB/realti/pull/15)) and `feature/rlt-37-source-ingestion` **7ff8714** ([PR #24](https://github.com/JongoDB/realti/pull/24)). Use their commands/guards and registered-source pipeline. Home detail schedules facts; search remains a home list. RLT-77 generalizes PROP's PA-only registration validator through its existing interface. PA's RULES 36c is RLT-114.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Use `data/state-packs/NC/<release>.json`, schemaVersion 1, and existing import/check/review. | A state is data, never an evaluator or route branch. |
| Bind Form 2-T timing to confirmed form, edition, elections and amendments. | A public specimen cannot establish this household's contract. |
| Separate due diligence fee due date, delivery timing and remedies. | The July 2026 revision changes delivery/breach timing without moving the stated due date. |
| Keep the full statutory disclosure window as an attorney review task. | RULES cannot express its earliest ending event safely; DEAL already supports confirmed absolute dates. |
| Keep proposed agency changes in review evidence and explicit pending copy. | Neither a proposed date nor approval for republication establishes commencement. |
| Reuse COST's credited-purchase-funds accounting and NCHFA references. | Deposits must count once; published maxima are not household proceeds. |
| Query OneMap through PROP and reuse OFFER's prepared county sales. | Parcels and stamp-derived sales have different sources, rights and precision. |
| Preserve all missing local coverage and source dates. | Absence must not look like a zero tax, no requirement or current evidence. |

## Pack contract and observable behavior

Use RULES schemaVersion 1, NC release 1, fixtureOnly false, immutable rule versions 1, and normal import/check/confirmation. Import resets status/reviewer/verification; this spec supplies none. Preserve upstream source warnings, historical pins, access and missing-data behavior. Every guide/estimate shows source, permitted quote, effective basis, status, verification/input dates and **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Unknowns say **Not on file** with whom to ask.

### Statewide rule inventory (RLT-75)

Prefix IDs with `NC.`; scope `{state:"NC"}`. Unqualified conditions are terms.*, except primaryResidence (household.primaryResidence). Conditions conjoin state and the row's phase/stage (`terms.stage`); listed multiple stages are alternatives. Owner is initial owner_role/askRole, with PLAN's domain mapping and no automatic person assignment. Tasks remain undated unless PLAN/DEAL confirms a date; facts/fees/taxes supply context/COST, not duplicate payment Steps. All operative rows target **Confirmed through RLT-75**, checked **2026-11-12** here. effectiveAt is as_of unless specified. Sources/dates below.

| ID / topic / phase / owner | Applies when | Statement, effect and counting | Source / effective basis |
| --- | --- | --- | --- |
| `agency.wwrea` / buyer_agreement / pre_offer / agent | licenseeInvolved true; nonAuctionSale true | **Review Working With Real Estate Agents at first substantial contact.** Task: broker provides/reviews disclosure and representation; confidential discussions can trigger contact. Remote impracticality: transmit earliest opportunity, within three days; review earliest practicable opportunity. No computed cutoff. | A1, A2; .0104 current amendment basis 2021-07-01; current WWREA edition 2022-01-01. |
| `agency.buyer-agreement` / buyer_agreement / pre_offer / agent | buyerAgencyApplies true | **Review and sign the buyer agency agreement by the offer.** Task/code buyer_agreement. Written/signed by either party's offer; from formation if time-binding or restricting other/no-agent work. NAR policy stays separate. | A1(a); 2021-07-01 amendment basis. |
| `agency.dual-consent` / buyer_agreement / pre_offer / agent | dualAgencyProposed true; nonAuctionSale true | **Ask your agent to explain representation and written dual-agency authority.** Task, .0104(d),(i),(j); rights/conflicts to attorney, no invite-based agency inference. | A1; 2021-07-01 amendment basis. |
| `contract.review` / periods / under_contract / agent | stage under_contract | **Confirm the signed form, edition, elections and addenda.** Task, code purchase_contract; no default form or deadline. | F25, F26; edition-specific, as below. |
| `diligence.review.2026-07` / option_due_diligence / under_contract / agent | contractFormCode 2-T; dueDiligenceEnabled true | **Confirm the due diligence deadline in your signed copy.** Fixed-date task; separate diligence.period.2026-07 uses contractEffective + confirmed dueDiligenceDays, calendar/anchor excluded/no roll/17:00 property time. No duration default. | F26 §1(f), §22; edition 2026-07-01; older signed editions retain their own evidence. |
| `diligence.fee-due.2026-07` / periods / under_contract / agent | contractFormCode 2-T; dueDiligenceFeeAgreed true | **Confirm the due diligence fee due on the effective date.** Period: offset 0 after contractEffective, calendar, no roll/cutoff. Separate fee `diligence.fee.2026-07` uses money.dueDiligenceFee, recipient seller, refundable conditional, creditedAtClosing yes, paymentPeriodRuleId NC.diligence.fee-due.2026-07. Refund questions go to attorney. | F26 §1(d),(i); 2026-07-01, effectiveAt contractEffective. |
| `diligence.fee-delivery.2026-07` / periods / under_contract / agent | same form/fee gates; contractEdition 2026-07 | **Confirm delivery timing for the due diligence fee.** One business day after contractEffective, anchor excluded/no roll/cutoff; Board calendar below. No breach/cure/termination/access-right determination. | F26 §1(i), §6(a), §22; 2026-07-01, effectiveAt contractEffective. |
| `earnest.initial.2026-07` / periods / under_contract / agent | contractFormCode 2-T; initialEarnestAgreed true | **Confirm delivery of initial earnest money to the escrow agent.** Five calendar days after contractEffective, anchor excluded/no roll/cutoff. Separate `earnest.initial-fee.2026-07`: money.initialEarnest, recipient escrow, refundable conditional, creditedAtClosing yes, paymentPeriodRuleId NC.earnest.initial.2026-07. | F26 §1(d), §22; 2026-07-01, effectiveAt contractEffective. |
| `earnest.additional.2026-07` / periods / under_contract / agent | contractFormCode 2-T; additionalEarnestAgreed true | **Confirm the additional earnest money date in your signed copy.** Task; elected date at 17:00 property time, not another five days. Separate `earnest.additional-fee.2026-07`: money.additionalEarnest, escrow, conditional refund, creditedAtClosing yes, paymentPeriodRuleId null. | F26 §1(d); 2026-07-01. |
| `escrow.receipt` / periods / under_contract / agent | brokerHoldsDeposit true | **Ask your agent to confirm receipt and escrow handling.** Task: three banking days from receipt generally; pending-offer instruments/custody exceptions use distinct anchors/counts. No blanket escrow calculation or substitution for buyer delivery. | A3; amendment 2015-07-01. |
| `disclosure.residential` / disclosure / pre_offer / agent | residentialDisclosureApplies true | **Review the Residential Property and Owners' Association Disclosure Statement before your offer.** Task/code nc_residential_disclosure → disclosure, separate from HOA/condo packages. | D1, D3(a); 2015-01-01 substantive regime; D1's technical revision 2025-06-26. |
| `disclosure.mineral` / disclosure / pre_offer / agent | mineralDisclosureApplies true | **Review the Mineral and Oil and Gas Rights Mandatory Disclosure Statement before your offer.** Task/code nc_mineral_disclosure → disclosure; independent scope/exemptions. | D2, D3(a), D4; 2015-01-01. |
| `disclosure.late-residential`; `disclosure.late-mineral` / disclosure / under_contract / attorney | corresponding scope true; corresponding receivedByOffer false | **Ask your attorney to confirm the disclosure review window now.** Separate tasks: earliest of receipt+3 calendar days, contractMade+3, settlement/occupancy (lease-option settlement separately). No computed due_on/cancellation badge. | D3(b); 2015-01-01. |
| `disclosure.exception` / disclosure / pre_offer / attorney | either disclosure scope false | **Ask your attorney to confirm the disclosure exception and remaining duties.** Task; unknown scope is a gap, never inferred false. | D1–D4; 2015-01-01 regime. |
| `closing.attorney`; `closing.title`; `closing.recording` / attorney_review or funding / under_contract, closing / attorney | stage under_contract/closing | Three tasks with exact copy below; no period or fixed settlement-to-recording lag. | L1–L4; opinion revised 2012-01-26; recording statute current text 2021-07-22. |
| `tax-relief.ask` / taxes / post_close / title | primaryResidence true | **Ask your county assessor about AV-9 property tax relief and the applicable tax year.** Task, no eligibility/intake of personal criteria or relief paperwork. | H1, H2; common-deadline text basis 2009-07-01. |
| `tax-relief.june` / periods / post_close / title | primaryResidence true; taxReliefApplicationPlanned true | **Confirm your AV-9 application by June 1.** Annual June 1 after closing, firstOccurrence on_or_after, no roll/cutoff/calendar, three-null CORE day-count fields. County confirms January 1 eligibility, application year/late filings; no next-year entitlement. | H1, H2; 2009-07-01 common-deadline basis, not original elderly-exclusion commencement. |

All diligence/earnest task/period/fee IDs use suffix **.2026-07** and require form **2-T**, edition **2026-07**, `standardTimingUnmodified=true`, their row's elections and effectiveAt **events.contractEffective**. Prefix cross-references with NC, including paymentPeriodRuleId. Fixed diligence uses diligence.review; relative uses diligence.period, exclusively. **2025-07/other editions use contract.review and private DEAL-confirmed terms/dates**, without F26 financial treatment. They remain supported manual work. Do not put different editions in successive versions of one ID: RULES selects before applicability and cannot fall back. A later edition gets distinct IDs; ordinary versions revise evidence for the same edition.

Closing IDs: **NC.closing.attorney** and **NC.closing.title** use topic attorney_review, phase under_contract, askRole attorney, stages under_contract/closing; **NC.closing.recording** uses funding, phase closing, same role/stages. All task effects, as_of, no date arithmetic. Fee envelopes inherit their paired period's topic/phase/role/conditions; additional-fee inherits additional's. Context facts are stage-independent; requiredDocumentCode is null unless named.

**Agency proposal, checked 2026-11-12:** May's .0104 repeal/.0205–.0207 package targeted 2026-10-01 [A4]. The Commission withdrew the all-broker dual-agency prohibition July 15 [A5], then approved a provisional-broker replacement for republication/comments/hearing September 23, proposed **2027-07-01** [A6]. October/November reports establish no final commencement [A7]. Copy: **Agency rule change pending · Proposed July 1, 2027; not an adopted effective date. Ask your agent or attorney about current requirements.** Keep it registered review evidence outside operative coverage; no new pending-law enum or October repeal assumption. A Confirmed explanation confirms the proposal's status, not its prohibition. Final authoritative adoption/commencement requires a new checked/confirmed version.

### Declared transaction facts and dates

Use RULES declarations/wrappers/unknowns, PLAN's sole writer and DEAL's confirmed mapping. Grouped names retain the first namespace.

| Declaration | Shape / meaning / askRole |
| --- | --- |
| terms.stage; terms.contractFormCode; terms.contractEdition | Stage enum pre_offer/under_contract/closing/post_close; form enum 2-T/other; edition enum 2025-07/2026-07/other. Agent; no default or footer-only edition detection. |
| terms.licenseeInvolved; nonAuctionSale; buyerAgencyApplies; dualAgencyProposed | Separate booleans; agent. Agency facts are not membership/Participant facts. |
| terms.standardTimingUnmodified; dueDiligenceEnabled; dueDiligenceFeeAgreed; initialEarnestAgreed; additionalEarnestAgreed; brokerHoldsDeposit | Separate booleans; agent. Explicit zero amount differs from no agreement. |
| terms.dueDiligenceDateKind; terms.dueDiligenceDays | enum fixed/relative; integer 0–3660; agent. Unknown/contradictory elections leave dates unresolved. |
| terms.residentialDisclosureApplies; mineralDisclosureApplies; residentialReceivedByOffer; mineralReceivedByOffer | Separate booleans; attorney for scope, agent for actual receipt prior to or at the offer. No reused all-disclosures exemption. |
| terms.taxReliefApplicationPlanned | Boolean; title. A filing reminder election, not age/income/disability or eligibility. |
| terms.stateExciseBuyerBps; terms.localTransferBuyerBps | Separate integer 0–10000 declarations; title/attorney-confirmed allocation for that component, subject to liability rules. |
| money.dueDiligenceFee; initialEarnest; additionalEarnest; stateExciseTaxable; localTransferTaxable | Money declarations, integer cents 0–9007199254740991; agent for contract amounts, title for independently confirmed taxable bases. COST retains its smaller input cap. |
| events.contractEffective; contractMade; firstSubstantialContact; residentialDisclosureReceived; mineralDisclosureReceived; dueDiligenceDue; additionalEarnestDue; settlement; occupancy; closingPlanned; closing; conveyancePlanned; conveyance | Events use RULES shape/snake_case countsFromKey, contractEffective→contract_effective. Agent for contract/receipt, attorney for contractMade, title for closing/conveyance. Never substitute upload. |

`countyTimeZones`: all NC counties → **America/New_York** [G1]. Calendar `NC.2T.board-banking` v1 covers **2026–2027**, Saturday/Sunday plus explicit Board-observed holidays from [K.8](https://www.federalreserve.gov/aboutthefed/k8.htm), updated **2026-07-08**. Include **2026-07-03**, **2027-06-18, 12-24, 12-31**: Board closures differ from Reserve Bank operations. Pin calendar/evidence through RULES; missing zone/year/calendar leaves dates unresolved. Older editions need their own banking-definition evidence.

**RULES open item:** min(receipt+3, contractMade+3, settlement, occupancy) needs mixed offsets/ending events that anchorChoice cannot express. Ship the attorney task and DEAL's confirmed absolute date; any calculated legal window requires a generic RULES amendment, never NC arithmetic or an applicability boolean bypass.

### Form revisions and source rights

[July 2025 summary](https://www.ncrealtors.org/wp-content/uploads/070125formchangessummary-residential.pdf) [F25]: readability/layout rewrite, concessions moved to page 1, remedies to §6(a), disputed-escrow clarification and other-property disclosure distinguished from a contingency. No automatic financing contingency.

[July 2026 public redline](https://www.ncrealtors.org/wp-content/uploads/markedup0726-2-T.pdf) [F26]: retains effective-date fee/five-day initial deposit; adds next-banking-day delivery and §22 banking definition, changes access-before-fee language and governmental-reporting cooperation. [Publisher's 2026 summary](https://www.ncrealtors.org/question/summary-of-2026-changes-to-nc-realtors-residential-forms/) [F27], released May 27, explains delivery/breach and separate written-demand cure. Never automate breach, termination or reporting-law applicability.

The redline still prints **Revised 7/2025** and contains deleted/inserted text: visually verify surviving spans/locators and publication/transition evidence. No footer-only edition detection. Register rights under RULES before storing/quoting permitted minimal excerpts; no clean/member form, template or guidelines reproduction. If permission is unestablished, keep links/paraphrases and operative gaps. Household signed evidence stays private.

### Attorney closing and unauthorized practice

G.S. 84-2.1 [L1] and advisory opinion [L2], revised **2012-01-26**, require an NC attorney for closing legal services, while permitting limited nonlawyer signing/disbursement functions. Do not promise attorney attendance at every signing. G.S. 58-26-1 [L3] requires the independent NC attorney title opinion for title insurance; G.S. 45A-4 [L4] governs good funds/recording, not licensure.

Exact Step title and reason, each attorney-owned, title domain, under_contract/closing, with the cited source component and fixed notice:

| Step | Exact reason |
| --- | --- |
| **Confirm your North Carolina closing attorney** | **Ask the North Carolina attorney you choose to confirm whom they represent and which legal closing services they will provide. North Carolina closing legal services require a licensed North Carolina attorney. Confirm signing arrangements with that attorney.** |
| **Ask your attorney about title and closing documents** | **Ask your attorney to explain the title examination, any title concerns, and the legal documents for this purchase. If title insurance will be issued, ask about the required attorney title opinion. Questions about your rights belong with your attorney.** |
| **Confirm recording, disbursement and keys with your attorney** | **Signing, recording, disbursement and possession can happen at different times. Ask your attorney to confirm when the required documents have been recorded and the requirements for disbursement have been met. North Carolina permits funds needed for recording fees and excise tax before recording; other closing funds wait until the required recording. Confirm keys separately under your agreement.** |

Realti organizes questions and records confirmed dates/status. It never retains/chooses an attorney, represents parties, prepares conveyance contracts/deeds, examines or passes on title, clears liens/survey exceptions, determines closing conditions or authorizes recording/disbursement. Never determine rights, breach, enforceability, waiver, refunds or cancellation. Free service/disclaimers do not avoid §84-2.1. Done proves no clearance/payment.

Rights questions use ROOM's **Ask your attorney** and source guards; pre-contract attorney questions stay household-coordinated outside Realti. No automatic messages/referrals/adoption gate. DOCS owns wire safeguards; NOTIFY owns confirmed-date reminders. LEGAL RLT-18 reviews this exact copy before public readiness.

## Local coverage and costs (RLT-76)

Reuse PA's in-use inventory: **every saved home plus active Deal property**, retaining historical pins. CORE RLT-35 derives five-digit countyFips from the unique Census address match; never ZIP/postal city, typed county or OneMap. Address changes invalidate old geography; DEAL uses its sourced signed-address snapshot.

Use existing RULES 36c: `coverage.localTopics=[{topic:"taxes",scopeField:"countyFips"}]`. Each in-use county needs a current checked county tax explanation/explicit no-additional-tax evidence; statewide coverage cannot hide missing counties. Populate coverage.taxes at every engine-required scope/kind, with cited zeros only. Unresearched local requirements show **Local rule not on file: ask your title company**; COST retains **Known costs subtotal**. No blanket no-resale-requirements claim.

### Excise and county component rows

`NC.state.excise`: taxKind excise; money.stateExciseTaxable; perUnit `{unitCents:50000,chargeCents:100,roundUnits:"up"}`; roundCents up; group NC.conveyance/add/no replacements. T1: **“one dollar ($1.00) on each five hundred dollars ($500.00) or fractional part thereof”**. Rate/base effective **1991-08-01** [T2]. Liability seller-only/nonoverridable for remittance; customarySplit buyer 0/seller 1. A buyer allocation conflict asks title/attorney; any separate reimbursement figure in COST cannot limit collector rights.

Tax ruleId equals componentId; topic taxes, phase closing, askRole title, applicability scope plus ordinaryTaxableConveyance, without a stage gate. Set negotiatedBuyerBpsFact to terms.stateExciseBuyerBps for state and terms.localTransferBuyerBps for county; use each independently under RULES' conflict handling.

Follow PA's planned-event estimate: effectiveAt/effectiveDateEvent both events.conveyancePlanned (expected recording/conveyance). Execution-transition counties use new event declaration events.instrumentExecutionPlanned, countsFromKey instrument_execution_planned, title. Actual dates require explicit confirmation, never today/contractMade. Confirm bases independently; unusual/partial/multi-parcel conveyances or leases stay professional scope/amount questions.

Seven counties have special **authority**, which does not prove a current levy. Supported local components use `NC.county.<FIPS>.land-transfer`, taxKind transfer, money.localTransferTaxable, same additive group, perUnit `{unitCents:10000,chargeCents:100,roundUnits:"up"}`. Never unrounded price × 1%. Same transferor-liability/seller split as state, with each act's collection provision and F26 §8(i) as separate contractual authority. Confirm collector/commencement before publication.

| County / FIPS | Authority; effective authority date | Current evidence / source quote / release treatment |
| --- | --- | --- |
| Camden / 37029 | [S.L. 1985-954 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-954.html), ratified 1986-07-09; recording transition | [County Land Transfer](https://www.camdencountync.gov/436/Land-Transfer): **“1% Land Transfer Tax on the total consideration”**. Rate supported; levy commencement unknown. |
| Chowan / 37041 | [S.L. 1985-881 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-881.html), 1986-07-03; recording | [County recording page](https://www.chowancounty-nc.gov/index.asp?SEC=%7BD9B86B00-6EDB-40AA-8BEC-01C05EADB248%7D&Type=B_BASIC&persistdesign=none): **“1% of the sale price.”** Commencement unknown; state $1,000 shorthand does not override T1. |
| Currituck / 37053 | [S.L. 1985-670 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-670.html), 1985-07-10; execution. [S.L. 1991-47](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1991-1992/SL1991-47.html) repealed sunset 1991-04-23. | [County tax rates](https://currituckcountync.gov/tax/tax-matters/): **“$1 per one-hundred dollars or fraction thereof”**. Page update 2026-07-01; commencement unknown. |
| Dare / 37055 | [S.L. 1985-525 §2](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-525.html), authority effective 1985-07-01; execution | [County land transfer](https://www.darenc.gov/departments/tax-department/land-transfer-tax): **“1% of the total consideration or value.”** County gives 1985-09-01 authorization; levy resolution needed. Direct 403; ingestion unverified. |
| Pasquotank / 37139 | [S.L. 1989-393 §§1–2](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1989-1990/SL1989-393.html), 1989-06-21; recording; referendum and resolution required | [County Tax Office](https://www.pasquotankcountync.org/tax-office/) links affidavit; [legislative analysis](https://webservices.ncleg.gov/ViewDocSiteFile/52326), 2011-03-03, records $1/$100 and collections. Current rate/commencement unverified; gap. |
| Perquimans / 37143 | Same S.L. 1989-393; 1989-06-21; recording; referendum/resolution | [County land transfer](https://www.perquimanscountync.gov/land-transfer-tax): **“1% rounded up to the next dollar”**; remaining liens included. Current rate supported; local commencement Not on file. |
| Washington / 37187 | Same S.L. 1989-393; 1989-06-21; recording; referendum/resolution | **Unresolved levy**, not operative 1% or confirmed zero. Perquimans lists Washington as levying, but the [2011 legislative analysis](https://webservices.ncleg.gov/ViewDocSiteFile/52326) says its referendum never passed. [Washington ROD](https://washconc.org/register-of-deeds/) supplies no current levy evidence. Ask county tax office/attorney. |

All county rows checked **2026-11-12**. Enabling/page-update dates are not levy commencement. RLT-76 obtains resolutions/current collector evidence; unavailable dates/conflicts permit checked explanation only, not operative 1%/zero. Resolving them is research work, not an owner policy vote. This corrects the issue's seven-current-levies shorthand.

Bases include remaining liens; never subtract mortgage or inherit state exemptions. Camden/Chowan have specified government/security/no-consideration/succession exclusions; Dare/Currituck have lease exceptions; the 1989 act adds limited secured-holder foreclosure/subsequent-transfer exclusions. T1 §§105-228.28–29 supplies no general first-time waiver. Initial calculation requires new title-confirmed Boolean terms.ordinaryTaxableConveyance=true; unknown/other cases show scope/base questions, not zero. Automated exclusions later require separately cited RULES attestations.

### COST rows and NCHFA references

Supply these in COST's existing line shape, not a calculator/UI fork:

| Line | Source and as-of | Payer / timing / precision |
| --- | --- | --- |
| State excise; separate local land transfer | Selected RULES versions above, effective event, source/check dates and conflicts | Transferor statutory liability; seller contractual allocation where confirmed. Calculated estimate; buyer contribution only through lawful confirmed treatment. Missing coverage/date/base remains a subtotal even when buyer share is normally zero. |
| Due diligence fee | Signed amount/edition and RULES fee treatment; professional credit confirmation | Buyer to seller before settlement. Credited purchase funds **D**, not an extra closing charge **C**. Paid amount is reported paid; unpaid amount is remaining before closing. Neither also enters general credits K. |
| Initial/additional earnest | Each confirmed amount, timing, escrow receipt and credit treatment | Buyer to escrow; each enters D once if confirmed credited. No total earnest plus its component deposits. Unknown payment/credit treatment stays a gap. |
| Attorney/title, recording, survey, inspections, association costs and tax adjustments | Dated provider quote, agreement or LE/CD; F26 identifies contractual allocation where applicable | Reuse COST's categories, no standard percentage or automatic annual-tax proration. Enter actual buyer amounts/timing; missing custom asks attorney/title. |

Retain COST's LE precedence/completeness. Fixture: $400,000, 20% down, $5,000 settlement costs, $3,000 diligence and $7,000 earnest credited → **$75,000 settlement**. Unpaid deposits also show $10,000 remaining before closing; paid deposits show Reported already paid. No program maximum, duplicate deposit/credit or refund promise.

Add **`data/assistance-programs/NC.json`** in COST RLT-49's strict catalog shape, order below. Fixed copy: **You may qualify — check with NCHFA or a participating lender. Realti has not checked eligibility.** Use COST notices/dates/limits/freshness. No personal eligibility/comparison, tracking, ranking or automatic credit.

| Program / official link | Headline public criteria, checked 2026-11-12 |
| --- | --- |
| [NC Home Advantage Mortgage](https://www.nchfa.com/home-buyers/buy-home/nc-home-advantage-mortgage) | First-time and repeat buyers; fixed-rate mortgage with assistance up to **3% of loan amount**. Published qualifying-income cap **$158,000**; credit **640**, manufactured homes **660**. NC principal residence within **60 days**, participating lender, eligible FHA/VA/USDA/conventional loan and its requirements. No agency sales-price ceiling; loan-program limits still apply. |
| [NC 1st Home Advantage Down Payment](https://www.nchfa.com/home-buyers/home-buyer-mortgage-products/nc-1st-home-advantage-down-payment) | **$15,000**, 0% deferred second mortgage. First-time means no principal-residence ownership in preceding **three years**; qualifying veterans/targeted-tract exceptions. Separate county/family income and **$525,000 sales-price and loan-amount limits**, credit 640/660 manufactured, NC principal residence within 60 days. Never use $158,000 as this program's family-income cap. |
| [Income and sales-price limits](https://www.nchfa.com/home-buyers/income-limits); [find a lender](https://www.nchfa.com/home-buyers/find-lender) | Official reference links, unranked. CORE county selects both public income bands, never household attributes/targeted eligibility. Unverified county numbers show County limits: Not on file · Ask an NCHFA participating lender. |

Assistance is deferred subordinate debt, forgiven **20% annually at the end of years 11–15**, subject to terms; sale/transfer/refinance or note conditions can require repayment. Link approved-subordination exceptions; no free-grant claim or combining $15,000 with 3% DPA. Sources: [Home Advantage July guide](https://www.nchfa.com/sites/default/files/2026-07/NCHomeAdvantageMortgageProgramGuide.pdf), [1st guide through 2026-09-17](https://www.nchfa.com/sites/default/files/2026-09/18/NC1stHomeAdvantageDownPaymentProgramGuide.pdf), including recapture conditions. Logs date limit revisions **2026-06-15**; reservation-effective dates remain Not on file until established. COST freshness/readiness gates apply; program references are not RULES Confirmed.

## Enrichment (RLT-77)

### NC OneMap parcels

Endpoint **`https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1/query`**; [schema](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1). Polygon layer 1, not point layer 0; anonymous metadata/selected queries checked **2026-11-12**. All **100 counties plus Eastern Band lands**, with incomplete attributes and no survey guarantee.

Register `nc.onemap` in `data/property-facts/registrations/NC.json` through PROP schemaVersion 1/coverage `{state:"NC"}`. Extend enumerated adapter IDs and per-adapter positive validation, preserving PA restrictions. Reuse national parcel keys/provenance; no panel/state-engine branch or overwriting listing/Census facts.

Use PROP's point-query template (Census point, intersects, inSR 4326, no geometry, 100-record bound) and explicit outFields below. Require matching CORE county and one exact situs/unit using OFFER's shared USPS normalization; missing/multiple parcels or conflicting polygons give no_match/ambiguous. Collapse duplicates only with identical parcel identity/selected attributes. No nearest/fuzzy widening or owner lookup.

| Selected fields | Mapping / panel behavior |
| --- | --- |
| parno,altparno,nparno,stcntyfips,cntyname; siteadd,sunit,scity,sstate,szip | Parcel ID; exact matching only for situs/county fields, discarded after validation except parcel identifiers/provenance. Never overwrite Census geography. |
| recareano,recareatx,gisacres | Recorded acreage preferred only with unambiguous recorded-acre units; otherwise label GIS-computed acreage separately. Convert acres × 43,560 to parcelSqft for existing parcel.area; preserve original measure/source in note. No building floor area in OneMap. |
| parval,parvaltype,landval,improvval | Parcel assessment and explicit value type; component values support validation/context, never sum when a total exists. USD→integer cents; reject nonfinite/negative/sentinels. A zero valuation without county semantics is Not on file, not a tax exemption. |
| structyear,struct,multistruc,structno | Primary-building year only when positive plausible year and unambiguous primary structure; 0/unknown or uncertain multiple structures → Not on file. No inference from land use. |
| revisedate,revdatetx,reviseyear,sourcedate,sourcedatx,transfdate,sourceagnt | Preserve each field's documented precision as revision/source/standardization provenance; none proves assessment tax year or recording completeness. Conflicting textual/date versions produce a date gap. |

OneMap has **no price/stamps, annual tax or building-floor-area field**. Keep those national gaps; COST gets parcel/assessment context only, no inferred tax base/proration. Drop ownership, subsurface-owner, mailing (including mcity/mstate/mzip), legal-description and unknown fields immediately; never `outFields=*`, owner matching or raw storage/logs. Extend PROP's privacy tests.

[FAQ](https://www.nconemap.gov/pages/parcels): county uploads requested **quarterly**, actual schedules vary. Realti TTL **30 days**. [County transformation dates](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels_Transform_Dates/FeatureServer/0) qualify standardization only; use a reviewed small county-date manifest, not another per-home fetch. Catalog modified **2026-11-03** is not data-through. Record revision/source dates retain precision; unknown as-of stays missing, Checked is retrieval. Missing situs observed in Mecklenburg is a matching gap, not a permanent county exclusion.

[Terms](https://www.nconemap.gov/pages/terms), updated **2026-07-22**, permit free unrestricted use without written release, as-is. Retain county/Eastern Band/EPA credits and requested citation **NC OneMap (2019). North Carolina Department of Information Technology, Government Data Analytics Center, Center for Geographic Information and Analysis.** Preserve not-a-survey caveat. PROP owns unchanged 3-second/1-MiB source bounds, two requests, 24-second chain, 30-second lease, 32-KiB storage, cooldowns, scheduling, polling and address/authority fences. Regrid remains disabled; national-only operation works.

### Excise stamps and county sales

Reuse **OFFER RLT-66b/RLT-120** mapping, precision, preparation/staging/trace proof, source-rights/LEGAL gate and sales DTO. No second fetch/preparation/comps engine. Whole-dollar **state** stamps T>0 imply cents **`[50000(T−1)+1,50000T]`**. Linear's stamps÷2×$1,000 is the upper endpoint; panel shows **Consideration inferred from excise stamps** and the range, source/sale/as-of/check dates. $800 stamps → **$399,500.01–$400,000.00**. Exclude unidentified/combined/local/zero/fractional stamps, exemptions, unsupported validity, multi-parcel totals and conflicts; county's retained half is not full stamp value.

Bounded inventory checked **2026-11-12**: no verified raw-state-stamp feed for the seven local counties; this is an ingestion gap, not absence of public records. Initial mapping remains Mecklenburg, gated by OFFER. ROD human lookup is follow-up, never a deed/people scraper.

| County | Public source checked / machine-readable limit |
| --- | --- |
| Mecklenburg / 37119 | [County download catalog](https://maps.mecklenburgcountync.gov/openmapping/data.html), [ownership dictionary](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcel_Ownership_Data.html), [CAMA dictionary](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcels_with_CAMA_Data.html). Historical sales download; stamp-derived price documented. Catalog's sales file dated 2026-11-12, bulk retrieval 403 here: actual headers/validity codes/reduced size still require RLT-120 proof. No commercial reliance on live county APIs. |
| Camden / 37029 | [County-linked parcel service](https://services7.arcgis.com/f8vjF7CsMeTPBIVC/arcgis/rest/services/Tax_Property_Information_view/FeatureServer/0): sale date/deed IDs, no price/stamps. No usable free stamp-sales feed verified. |
| Chowan / 37041 | [County sales-list notice](https://www.chowancounty-nc.gov/index.asp?SEC=A1BE8259-A760-4CA4-8A10-B63963D41603) discontinued its old list format 2016-01-01, points to human Sales Search. No verified current bulk/API stamp source. |
| Currituck / 37053 | [County parcel layout](https://currituckcountync.gov/wp-content/uploads/aa502nccur-parcel-layout.pdf), [XLSX](https://www.currituckcountync.gov/wp-content/uploads/aa502nccur-updated-parcel.xlsx), advertised 2026-09-16: price/date/qualified-sale fields advertised, file returned 403. Stamp derivation/current headers/terms unverified. Candidate only. |
| Dare / 37055 | [Download catalog](https://tax.darecountync.gov/downloads/) advertises parcel CSV dated 2026-11-12; retrieval 403, columns unverified. [Land-transfer search](https://tax.darecountync.gov/landtransfer/) says daily recorded-transfer updates after 2001 and warns of missing parcel numbers; no machine export verified. |
| Pasquotank / 37139 | [2026 parcel layer](https://services2.arcgis.com/0sC2n3LxYOcxBOg0/arcgis/rest/services/PasquotankCountyNC_20260101/FeatureServer/0): deed dates/references and values, no price/stamps. No usable free stamp-sales feed verified. |
| Perquimans / 37143 | [County property-card/GIS page](https://www.perquimanscountync.gov/property-cards-and-gistax-maps): public human lookup; no free machine-readable stamp-sales source verified. |
| Washington / 37187 | [County-linked parcel JSON](https://services6.arcgis.com/hBMRLv0wWV0IhJ8I/arcgis/rest/services/Washington_Service/FeatureServer/9): SalePrice/SaleDate/QualifiedFlag/deed/Pin exist, edited 2026-10-15. Stamp derivation, reuse rights, eligible-sale coverage and cadence unverified; license blank. Do not call it an exact/stamp-derived supported source. |

Other **92 counties were not evaluated for stamp/sale ingestion**. Absent mappings show OFFER's **Comparable sales: Not on file · Ask your agent for recent comparable sales, or your county recorder for recorded transfers**. Additional counties require reviewed shared mappings/terms/precision/quality; no cached sales when file/key/clearance is absent.

Mecklenburg [policy](https://maps.mecklenburgcountync.gov/openmapping/index.html) permits downloaded reuse but prohibits commercial reliance on live APIs; dictionaries disclaim secondary distribution. Preserve OFFER's counsel gate and agent-snapshot exclusion. Ownership metadata says weekly, CAMA weekday updates/processing lag; actual extract/source-through dates matter. Reuse OFFER weekly preparation, seven-day Update due and thirty-day exclusion.

## Readiness and re-checks

Complete topic coverage with inventory rules plus `NC.disclosure.context` (topic disclosure, fact disclosure_regime disclosure, D1–D4), `NC.sales.context` (topic sale_prices, fact sale_price_publication limited, Mecklenburg scope and dictionaries), and `NC.property.title` (topic property_regime): **Ask your attorney about how title will be held** (L1/L2). Context facts use pre_offer/agent, as_of and unknown effectiveFrom: explanatory only. The title task uses pre_offer/attorney and L2's revision date. No household ownership/community-property determination or unsupported wet/dry label; unresearched sale-price scopes remain gaps.

| Readiness item | Owner/evidence; all remain pending until actual review |
| --- | --- |
| rules | RLT-75: current snapshots, independent checks, owner confirmations, complete topic coverage. |
| local_costs | RLT-76 + CORE RLT-35 + RULES 36c/RLT-114: all in-use jurisdictions, dates, components/zeros; Washington conflict and unresearched locals remain open. |
| assistance | RLT-76 + COST RLT-49: reviewed NC catalog/current in-use county limits and dates. |
| enrichment | RLT-77 + PROP: OneMap terms, registration, fixtures and honest gaps; optional enrichment never gates national features. |
| mls | **Owned elsewhere: MLS RLT-19**, Canopy route per vision. |
| comps | **Owned elsewhere: OFFER RLT-120/66b** and LEGAL clearance; Mecklenburg alone is not statewide coverage. Unsupported in-use counties keep readiness open pending a reviewed route. |
| legal | **Owned elsewhere: LEGAL RLT-18**, exact attorney copy, G.S. 84-2.1/93A-2, advisory opinion and form/data rights. |
| buyer_agreement | RLT-75 + PLAN RLT-47: current law, formation/offer timing, separate pending proposal and NAR policy. |

Use PA's report and RULES' eight keys/reviewer/date/evidence. New jurisdictions/stale sources reopen affected items; Step completion establishes no readiness. Private use/signup remain RULES/LAUNCH policy.

Recheck **every July 1**, plus RULES RLT-39's 30-day registered-source checks: A1–A7; each year's public redline/change announcement; D1–D4; L1–L4; AV-9; T1/T2; county authorities/collector pages; NCHFA program/limits pages. Watch Commission meeting/rulemaking evidence monthly while pending and before proposed commencement. Review announced forms before July 1 and again July 1. No June substitute, site crawl, NC scheduler or auto-confirmation; changed/failed/overdue sources retain RULES warnings/gaps.

NCHFA uses COST's existing human July review/monthly hash policy. Guides are **64/104 pages**, above RULES' default 50-page cap: use shorter permitted official program/limit sources for ingestion and human-linked guide context; no silent cap/budget increase. OneMap schema/terms/county-date manifest: quarterly and on change; household TTL remains PROP. OFFER retains weekly sales preparation.

## Evidence register

Checked **2026-11-12**. County/program/enrichment links above are additional primary evidence. Quotes identify anchors; actual import needs adequate permitted snapshot context, real hashes/locators/check dates. Unknown effective dates allow explanation only. NCREC/individual OAH fetch failures and older chapter history require reconciliation against current OAH/Commission evidence before confirmation.

| Key | Primary source / quote anchor / date basis |
| --- | --- |
| A1 | [OAH Chapter 58](https://reports.oah.state.nc.us/ncac/title%2021%20-%20occupational%20licensing%20boards%20and%20commissions/chapter%2058%20-%20real%20estate%20commission/chapter%2058%20rules.pdf), .0104(a),(c),(d): **“at first substantial contact”**, **“not later than the time one of the parties makes an offer”**. [Current OAH inventory](https://www.oah.nc.gov/21-ncac-58/open): amendment **2021-07-01**, newer than chapter footer. |
| A2 | [NCREC update](https://bulletins.ncrec.gov/2021/12/): WWREA disclosure/Q&A revision **2022-01-01**; [2021 introduction](https://bulletins.ncrec.gov/2021/03/): disclosure form mandatory **2021-07-01**. Use current disclosure, not superseded brochure. |
| A3 | A1 chapter .0116(a),(b): **“no later than three banking days following the broker's receipt”**; history amendment **2015-07-01**, not buyer delivery timing. |
| A4–A7 | [May package](https://www.ncrealtors.org/wp-content/uploads/AgencyRulePackage-May2026.pdf); [July withdrawal](https://ncrecblog.com/commission-meeting-of-july-15-2026/); [September decision](https://ncrecblog.com/commission-meeting-of-september-23-2026/): **“The proposed effective date is July 1, 2027.”** [October](https://ncrecblog.com/commission-meeting-of-october-21-2026/)/[November](https://ncrecblog.com/november-2026-updates/) checked, no final commencement. |
| F25–F27 | Public links above; F26 §§1(d),(f),(i),6(a),22: **“due on the Effective Date”**, **“within five days”**, **“next banking day”**. Edition July 2026; publication/transition and surviving spans must pass confirmation. |
| D1 | [G.S. 47E-4](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-4.html): **“shall furnish to a purchaser a residential property disclosure statement”**. [S.L. 2014-120 §49](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2013-2014/SL2014-120.html): **2015-01-01**; [2025-25 §§29,161](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2025-2026/SL2025-25.html) technical change **2025-06-26**. |
| D2 | [G.S. 47E-4.1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-4.1.html): **“shall furnish to a purchaser a mineral and oil and gas rights mandatory disclosure statement”**; S.L. 2014-120 §49(b), **2015-01-01**. |
| D3 | [G.S. 47E-5](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-5.html): **“whichever occurs first”**, **“The end of the third calendar day”**, **“Settlement or occupancy”**; **2015-01-01**. Notice/refund context goes to attorney. |
| D4 | [47E-1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-1.html): 1–4 dwelling units; [47E-2](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-2.html): (a) chapter exceptions versus (b) residential-only exceptions. **2015-01-01** regime. |
| L1 | [84-2.1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_84/GS_84-2.1.html): **“with or without compensation”**, **“abstracting or passing upon titles”**. Technical text **2025-06-26**, S.L. 2025-25 §§29,161. |
| L2 | [APAO 2002-1](https://www.ncbar.gov/for-lawyers/ethics-and-governing-rules/ethics-opinions/opinions/authorized-practice-advisory-opinion-2002-1/), Opinions 1–2: **“a lawyer must provide the necessary legal services”**. Revised **2012-01-26**. |
| L3 | [58-26-1(a),(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_58/GS_58-26-1.html): **“obtained the opinion of an attorney, licensed to practice law in North Carolina”**. Context paired with L2; historical commencement unestablished, no independent operative calculation. |
| L4 | [G.S. 45A-4(a)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_45A/GS_45A-4.html): **“shall not disburse any other funds”**, **“until the deeds, deeds of trust, and other required loan documents have been recorded”**. [S.L. 2021-93 §§1,15](https://ncleg.gov/EnactedLegislation/SessionLaws/HTML/2021-2022/SL2021-93.html), **2021-07-22**. Recording-fee/excise exception remains explicit. |
| H1–H2 | [105-277.1(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_105/GS_105-277.1.html): **“up to and through June 1”**; [2026 AV-9](https://www.ncdor.gov/2026-av-9-securedpdf/open), revision **5-25**: **“This application must be filed by June 1st to be timely filed.”** [S.L. 2009-445 §22(b)–(d)](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2009-2010/SL2009-445.html) supplies the same June 1 deadline for §§105-277.1B(n)/.1C(f), effective for tax years beginning **2009-07-01**. Use that common-deadline basis, not the 2026 form year as commencement; county still confirms application year/eligibility. |
| T1–T2 | [G.S. 105-228.28–30](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/ByArticle/Chapter_105/Article_8E.html): **“The transferor must pay the tax”**; [S.L. 1991-689 §§338,357(11)](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1991-1992/SL1991-689.html), rate/base **1991-08-01**. Scope/exemption versions require their own dates. |
| G1 | [DOT uniform time](https://www.transportation.gov/regulations/time-act), [49 CFR 71.4](https://www.ecfr.gov/current/title-49/subtitle-A/part-71/section-71.4), and CORE's Census contract. Geography/time zone only, no demographics. |

## Verification and PR plan

Keep three reviewable PRs. Suites name **docs/specs/state-nc.md**; start with observed failing tests and finish with no open /review issues. Use synthetic/permitted fixtures, fake clock/fetch/checker, PGlite and applicable Playwright/axe, never Neon/live AI/paid APIs. No new budget or service.

Step/intake integration waits for PLAN **RLT-44, RLT-45, RLT-110, RLT-111 and RLT-46**; confirmed contract dates use DEAL **RLT-58/RLT-59**, and shared questions use ROOM **RLT-65** as those entry points ship. Pack research and OneMap remain independent; NOTIFY delivery is no prerequisite.

| PR / dependencies | Changes | First failing test and required proof | Schema / owner action |
| --- | --- | --- | --- |
| **RLT-75: NC pack and confirmation.** RULES **RLT-36, RLT-104, RLT-37, RLT-38**; local coverage integration **RLT-114 / RULES 36c**; CORE **RLT-34/RLT-35** for real facts/Steps. | Release, declared facts, calendar/zones, original copy, evidence/rights and topic/readiness inventory. Integrate through PLAN; DEAL alone supplies signed dates. No schema extension for bounded disclosure windows. | `tests/state-rules/state-nc.test.ts`: **“NC imports as AI-drafted and pending agency text cannot become operative law.”** Test independent check/owner confirmation, 2025/2026 editions, due-date vs delivery, five-day initial vs fixed additional deposit, separate disclosure exceptions/earlier settlement, attorney-safe copy and annual filing/unknown-anchor cases. | **No DDL.** Owner reviews permitted evidence/dry-run, imports explicitly, checks/confirms actual rules. Source/AI setup remains RULES' approval, never inferred. Effective-date evidence required before operative use. |
| **RLT-76: County costs and NCHFA.** RLT-75; RULES **36/104/37/38/114**; CORE **35/34**; COST **RLT-48** estimate and **RLT-49** catalog. | State/county data, exact rounding/liability/bases, in-use report and local gaps, NC assistance catalog/current in-use limits. Resolve commencement/current-rate evidence and Washington conflict, or retain named gaps. Reuse COST arithmetic/freshness. | `tests/state-rules/state-nc-costs.test.ts`: **“An unresolved Washington levy is neither 1% nor zero and known costs remain a subtotal.”** Prove all seven evidence rows, separate tax components, $500/$100 boundary rounding, paid/unpaid deposits once, absent county/date and no first-time waiver. Catalog tests assert may-qualify/no personal comparison/no automatic proceeds. | **No DDL.** Owner reviews data/import/checks and current in-use coverage before readiness attestation; no NCHFA application/account. Unresolved evidence blocks that readiness item, not documentation or independent work. |
| **RLT-77: NC enrichment registration.** CORE **RLT-35**, PROP **RLT-54** and adapter interfaces; shared stamp path **OFFER RLT-120 (66b)** after RLT-66a. RULES pack data via **36/104/37**, no live-rule dependency for OneMap. | OneMap adapter, generic registration extension, source/date/missing DTOs, privacy fixtures; reuse OFFER's shared precision/prepared files for NC sales. Existing national adapters independent. | `tests/property-facts/state-nc.test.ts`: **“OneMap supplies sourced parcel facts without people, prices or invented taxes.”** Then shared OFFER fixture **“Eight hundred dollars of state stamps displays a range, never an exact $400,000.”** Prove county/situs ambiguity, missing attributes, bounds/403/429/address races, national-only mode, no raw names and no county live calls for prepared sales. | **No DDL**, reuse PROP JSONB. Owner reviews terms, real prepared-file proof/rights under OFFER before sales activation; OneMap needs no account/key. Owner alone deploys manually. |

Additional proof: effective **2026-07-02** → fee due July 2, delivery July 6 (Board closed July 3), initial earnest July 7. No automatic breach/cure task. Missing/out-of-range calendar leaves delivery unresolved; other forms/modified clauses have no defaults. Fixed 5 p.m. dates retain DEAL evidence; receipt never equals upload. Disclosure ending-event cases stay attorney review. Annual day-count fields remain null. Import replay/warnings preserve confirmed Steps; upstream role guards and household completion remain.

Read installed **Next 16.4.6** Server Components, caching, Route Handlers and after guides after npm ci. Reuse upstream scheduling/rendering/confirmation, sources/notices and phone/keyboard accessibility. Implementation runs relevant tests/types/lint/UI checks; this docs-only PR adds no product tests and does not wait for billing-blocked Actions.

**No DDL.** Any later need returns to its owning spec: additive tables/nullable columns, generated SQL and owner-approved reviewed new-statements-only script. Shared Neon has no migrations table: never db:migrate, replay/startup import, real-DB tests or auto-backfill. Owner alone deploys; merge deploys nothing. Only this file changes; Claude reviews/merges.

## Open questions for the owner

- **Public form capture/quotation:** recommend LEGAL RLT-18 verify permission for the public redline before snapshot storage/quotation; link/paraphrase and retain operative gaps meanwhile, with no form license purchase.
- **Mecklenburg secondary distribution:** retain [OFFER's existing source-rights question](offer-options.md#open-questions-for-the-owner); recommend counsel clear household display/function bundles before activation and keep agent redistribution off meanwhile.

No new spend, privacy intake or public availability promise. Existing [RULES budget/privacy](state-rules.md#open-questions-for-the-owner), COST upkeep and LEGAL gates remain; public checks/manual candidates cost $0. Evidence gaps and the bounded-window schema item are engineering/research work above, not owner decisions.
