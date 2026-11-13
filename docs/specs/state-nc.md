# North Carolina state guide

| | |
| --- | --- |
| **Status** | Proposed. Approval precedes implementation. |
| **Spec path** | `docs/specs/state-nc.md` |
| **Tracking** | [RLT-17](https://linear.app/jongodb/issue/RLT-17), P3 NC. Outcomes: RLT-75, RLT-76, RLT-77. |
| **Depends on** | [Vision](product-vision.md), Principles 7, 8, 10–12; [CORE](deal-model.md), [RULES](state-rules.md), [PA](state-pa.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PROP](property-facts.md), [DEAL](deal-timeline.md), [DOCS](documents.md), [ROOM](deal-room.md), [OFFER](offer-options.md), [CI](ci-hardening.md). |
| **Scope** | NC data and adapters. |

## Problem

NC needs sourced diligence, disclosure, tax and attorney-closing guidance in the shared workspace. Signed editions and missing evidence stay explicit. Research checked **2026-11-12** grants no confirmation or readiness.

## Existing interfaces and decisions

Main has RLT-34 commands in `lib/deals/` and RLT-37 ingestion in `lib/state-rules/sources.ts`. Reuse PA and these merged interfaces.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Use the existing pack engine and merged interfaces. | NC is data, not a code path. |
| Make the pending agency proposal an explanation task. | Confirmation proves only that it is pending. |
| Separate fixed and relative diligence rules by edition. | Signed elections determine timing. |
| Separate fee due date, delivery and remedies. | July 2026 changes delivery, not the due date. |
| Share PA's bounded-window RULES open item. | Neither state needs its own calculator. |
| Use coverage.taxes without a taxes localTopic. | The existing tax gap check covers every scope. |
| Use closingPlanned for all taxes. | COST has one settlement-date input. |
| Declare only consumed facts and confirmed tax bases. | Another scope boolean adds no evidence. |
| Include represented auction buyers in WWREA. | The exception concerns seller representation. |
| Keep AV-9 as an assessor question. | A filing election may expose sensitive traits. |
| Gate form-rule confirmation on LEGAL permission. | RULES needs stored quotes and snapshots. |
| Put derived stamp ranges only in OFFER. | OFFER owns comps, not PROP. |
| Follow up separately on customary payers. | Actual figures do not establish custom. |
| Cite property law for property_regime context. | Practice-of-law sources do not establish title rules. |
| Use the workbook's lock-effective date. | It explicitly dates NCHFA limits. |
| Attribute disbursement duties to G.S. 45A-4. | Realti cannot authorize payment. |
| Ask buyers to review agency terms, never to sign. | Realti organizes decisions. |
| Keep unknown local levies and dates as gaps. | Missing evidence must not imply zero. |

## Pack contract and observable behavior

Use `data/state-packs/NC/<release>.json`, schemaVersion 1, release 1, fixtureOnly false, rule versions 1. RULES owns review. Show sources, dates, status and: **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Missing data says **Not on file** and names whom to ask.

### Statewide rule inventory (RLT-75)

Prefix IDs with `NC.`; scope `{state:"NC"}`. By default, conjoin terms.stage equal to the row's phase; an explicit multi-stage condition replaces that default. Conditions mean terms.* except household.primaryResidence. Owner means askRole and PLAN role mapping. Unnamed document codes are null. PLAN or DEAL confirms dates.

Default effect: task. Researched **2026-11-12**. RLT-75 targets Confirmed rules subject to evidence gates. Default effectiveAt: as_of. Unknown commencement permits explanation only.

| ID | Topic; phase; owner | Applies when | Statement and effect | Source; effective basis |
| --- | --- | --- | --- | --- |
| `agency.wwrea` | buyer_agreement; pre_offer; agent | licenseeInvolved true | **Review Working With Real Estate Agents at first substantial contact.** Broker provides and reviews disclosure. Remote delivery: earliest opportunity within three days; review as soon as practicable. No calculated date. | A1–A2; amendment 2021-07-01; disclosure edition 2022-01-01. |
| `agency.buyer-agreement` | buyer_agreement; pre_offer; agent | buyerAgencyApplies true | **Review your buyer agency agreement. North Carolina requires it in writing and signed by the time an offer is made.** Code buyer_agreement. Required from formation if time-binding or restricting other or no-agent work. NAR policy is separate. | A1(a); 2021-07-01. |
| `agency.dual-consent` | buyer_agreement; pre_offer; agent | dualAgencyProposed true | **Ask your agent to explain representation and written dual-agency authority.** Rights questions go to attorney; no invite-based agency. | A1(d),(i),(j); 2021-07-01. |
| `agency.pending-proposal` | buyer_agreement; pre_offer; agent | licenseeInvolved true | Task; pending copy below. authorityKind explanation, effectiveFrom null; excluded from operative coverage. | A4–A7; no adopted effective date. |
| `contract.review` | periods; under_contract; agent | stage under_contract | **Confirm the signed form, edition, elections and addenda.** Code purchase_contract; no default form or date. | F25–F26; edition evidence below. |
| `diligence.review.2026-07` | option_due_diligence; under_contract; agent | dueDiligenceEnabled true; dueDiligenceDateKind fixed | **Confirm the due diligence deadline in your signed copy.** DEAL confirms the elected date at 17:00 property time. | F26 §1(f), §22; 2026-07-01. |
| `diligence.period.2026-07` | option_due_diligence; under_contract; agent | dueDiligenceEnabled true; dueDiligenceDateKind relative | **Confirm your due diligence period from the signed terms.** Period: contractEffective + dueDiligenceDays, calendar days, anchor excluded, no roll, 17:00 property time. No default duration. | F26 §1(f), §22; 2026-07-01. |
| `diligence.fee-due.2026-07` | periods; under_contract; agent | dueDiligenceFeeAgreed true | **Confirm the due diligence fee due on the effective date.** Period: contractEffective + 0 calendar days, no roll or cutoff. | F26 §1(d),(i); 2026-07-01. |
| `diligence.fee-delivery.2026-07` | periods; under_contract; agent | dueDiligenceFeeAgreed true | **Confirm delivery timing for the due diligence fee.** Period: contractEffective + 1 business day, Board calendar, anchor excluded, no roll or cutoff. No breach or cure determination. | F26 §1(i), §6(a), §22; 2026-07-01. |
| `earnest.initial.2026-07` | periods; under_contract; agent | initialEarnestAgreed true | **Confirm delivery of initial earnest money to the escrow agent.** Period: contractEffective + 5 calendar days, anchor excluded, no roll or cutoff. | F26 §1(d), §22; 2026-07-01. |
| `earnest.additional.2026-07` | periods; under_contract; agent | additionalEarnestAgreed true | **Confirm the additional earnest money date in your signed copy.** Elected date at 17:00 property time. | F26 §1(d); 2026-07-01. |
| `escrow.receipt` | periods; under_contract; agent | brokerHoldsDeposit true | **Ask your agent to confirm receipt and escrow handling.** Generally three banking days from broker receipt; exceptions have distinct anchors. Not buyer delivery. | A3; 2015-07-01. |
| `disclosure.residential` | disclosure; pre_offer; agent | residentialDisclosureApplies true | **Review the Residential Property and Owners' Association Disclosure Statement before your offer.** Code nc_residential_disclosure → disclosure. | D1, D3(a); 2015-01-01; technical revision 2025-06-26. |
| `disclosure.mineral` | disclosure; pre_offer; agent | mineralDisclosureApplies true | **Review the Mineral and Oil and Gas Rights Mandatory Disclosure Statement before your offer.** Code nc_mineral_disclosure → disclosure; independent scope. | D2–D4; 2015-01-01. |
| `disclosure.late-residential`; `disclosure.late-mineral` | disclosure; under_contract; attorney | corresponding scope true; corresponding receivedByOffer false | **Ask your attorney to confirm the disclosure review window now.** Separate tasks. Earliest end: receipt + 3 calendar days, contract made + 3, settlement or occupancy; lease-option treatment differs. No calculated deadline. | D3(b); 2015-01-01. |
| `disclosure.exception` | disclosure; pre_offer; attorney | either disclosure scope false | **Ask your attorney to confirm the disclosure exception and remaining duties.** Unknown scope stays a gap. | D1–D4; 2015-01-01 regime. |
| `closing.attorney`; `closing.title` | attorney_review; under_contract; attorney | stage under_contract or closing | Exact copy below. | L1–L3; opinion revised 2012-01-26. |
| `closing.recording` | funding; closing; attorney | stage under_contract or closing | Exact copy below; no assumed lag. | L4; 2021-07-22. |
| `tax-relief.ask` | taxes; post_close; title | primaryResidence true | **Ask your county assessor about AV-9 property tax relief and the applicable tax year.** Reason: **Timely AV-9 applications are due June 1. Ask your county assessor whether relief applies and which tax year and filing rules apply.** No eligibility intake or dated Step. | H1–H2; common-deadline basis 2009-07-01. |

Diligence and earnest rows require **contractFormCode 2-T**, **contractEdition 2026-07**, **standardTimingUnmodified true** and the listed election. effectiveAt is **events.contractEffective**. Fixed and relative diligence are exclusive. Other editions and amendments use contract.review and DEAL-confirmed terms without F26 treatment. Editions need distinct IDs: RULES selects versions before conditions.

Fee effects inherit the paired row's metadata and gates: refundable conditional, creditedAtClosing yes. Refund rights go to the attorney. Prefix references with NC.

| ID | Amount; recipient | paymentPeriodRuleId |
| --- | --- | --- |
| `diligence.fee.2026-07` | money.dueDiligenceFee; seller | NC.diligence.fee-due.2026-07 |
| `earnest.initial-fee.2026-07` | money.initialEarnest; escrow | NC.earnest.initial.2026-07 |
| `earnest.additional-fee.2026-07` | money.additionalEarnest; escrow | null; fixed date confirmed by DEAL |

**Pending copy:** **Agency rule change pending · Proposed July 1, 2027; not an adopted effective date. Ask your agent or attorney about current requirements.** May targeted 2026-10-01 [A4]. The Commission withdrew the all-broker prohibition July 15 [A5], then approved a provisional-broker replacement for republication September 23 [A6]. October and November show no final commencement [A7]. A Confirmed explanation confirms pending status only. Adoption needs new checked evidence; never infer repeal.

### Declared facts and timing

Use RULES wrappers and PLAN intake. Grouped names retain their namespace. Reuse national facts.

| Declaration | Shape and askRole |
| --- | --- |
| terms.stage | Enum pre_offer, under_contract, closing, post_close; agent. |
| terms.contractFormCode; terms.contractEdition | Enum 2-T or other; enum 2025-07, 2026-07 or other; agent. No footer-only inference. |
| terms.licenseeInvolved; buyerAgencyApplies; dualAgencyProposed | Separate booleans; agent. Never infer from Participants. |
| terms.standardTimingUnmodified; dueDiligenceEnabled; dueDiligenceFeeAgreed; initialEarnestAgreed; additionalEarnestAgreed; brokerHoldsDeposit | Booleans; agent. Zero differs from no agreement. |
| terms.dueDiligenceDateKind; terms.dueDiligenceDays | Enum fixed or relative; integer 0–3660; agent. |
| terms.residentialDisclosureApplies; mineralDisclosureApplies; residentialReceivedByOffer; mineralReceivedByOffer | Booleans; attorney confirms scope, agent confirms receipt by offer. |
| terms.stateExciseBuyerBps; terms.localTransferBuyerBps | Integers 0–10000; title confirms allocation; nonzero raises conflict. |
| money.dueDiligenceFee; initialEarnest; additionalEarnest | Integer cents 0–9007199254740991; agent. COST retains its smaller input cap. |
| money.stateExciseTaxable; localTransferTaxable | Same money shape; title confirms each base. |
| events.contractEffective; events.closingPlanned | Events; countsFromKey contract_effective and closing_planned; agent and title respectively. |

Use **America/New_York** throughout NC [G1]. Calendar **NC.2T.board-banking v1**, **2026–2028**, uses Saturday, Sunday and Board holidays from [K.8](https://www.federalreserve.gov/aboutthefed/k8.htm), updated 2026-07-08. Explicit observed closures include **2026-07-03**, **2027-06-18, 12-24, 12-31**, and **2028-11-10**. Pin the Board calendar, not Reserve Bank operations. Missing year or zone leaves dates unresolved.

Share PA's [RULES open item](state-pa.md#declared-transaction-facts-and-dates): **min(receipt + period, ending event)**, including contract-made, settlement and occupancy limits. Use attorney review and DEAL dates until RULES supports mixed offsets.

### Form revisions and permission

[July 2025 summary](https://www.ncrealtors.org/wp-content/uploads/070125formchangessummary-residential.pdf) [F25] moves concessions to page 1 and payment and dishonored-funds terms to §6(a), with readability and escrow clarifications. Remedies are §23; other-property disclosure is not a contingency.

[July 2026 redline](https://www.ncrealtors.org/wp-content/uploads/markedup0726-2-T.pdf) [F26] retains effective-date payment and five-day earnest delivery; adds next-banking-day fee delivery and §22 banking definition; revises access and reporting language. [Publisher summary](https://www.ncrealtors.org/question/summary-of-2026-changes-to-nc-realtors-residential-forms/) [F27], published May 27, explains delivery, breach and separate written-demand cure. Never automate those legal consequences.

Verify surviving redline text visually; its footer still says Revised 7/2025. **LEGAL RLT-18 must clear storage and quotation before diligence or earnest rules reach Confirmed.** RULES requires a permitted quote and snapshot. Until then retain operative gaps, links and paraphrases. Never reproduce member forms or guidelines; signed evidence stays private.

### Attorney closing and unauthorized practice

G.S. 84-2.1 and APAO 2002-1 [L1–L2] require an attorney for legal closing services, with limited nonlawyer functions. Do not promise attendance at every signing. Title insurance needs an independent NC attorney opinion [L3].

Attorney-owned Steps use PLAN's title domain. Exact titles and reasons:

| Step | Exact reason |
| --- | --- |
| **Confirm your North Carolina closing attorney** | **Ask the North Carolina attorney you choose to confirm whom they represent and which legal closing services they will provide. North Carolina closing legal services require a licensed North Carolina attorney. Confirm signing arrangements with that attorney.** |
| **Ask your attorney about title and closing documents** | **Ask your attorney to explain the title examination, any title concerns, and the legal documents for this purchase. If title insurance will be issued, ask about the required attorney title opinion. Questions about your rights belong with your attorney.** |
| **Confirm recording, disbursement and keys with your attorney** | **Signing, recording, disbursement and possession can happen at different times. Under G.S. 45A-4, the settlement agent may pay recording fees and excise tax before recording. Other closing funds stay in its trust account until the deed and loan documents are recorded. Ask your attorney to confirm that recording and the other disbursement requirements have been met. Confirm keys separately under your agreement.** |

Realti never chooses counsel, drafts conveyances, examines title, clears liens, decides rights or authorizes payment. Completion proves no clearance. Free service does not avoid unauthorized practice. Use ROOM's **Ask your attorney**; pre-contract questions stay outside Realti. DOCS owns wire safeguards; NOTIFY owns mail. LEGAL RLT-18 reviews this copy before readiness.

## Local coverage and costs (RLT-76)

CORE RLT-35 derives countyFips from the unique Census match, never ZIP or OneMap. Follow PA's in-use saved-home and active-Deal inventory and address invalidation.

Use **coverage.taxes**, as PA does: taxCoverageGaps checks every kind and relevant scope. Cite components and explicit zeros. Gaps show **Local rule not on file: ask your title company** and **Known costs subtotal**. No taxes localTopic.

### Excise components

Tax ruleId equals componentId; topic taxes, phase closing, askRole title, no stage gate. Use **effectiveAt {eventKey:"events.closingPlanned"}** and matching effectiveDateEvent throughout, as PA maps COST's settlement date. The 1985 execution transitions need no second input.

| Component | RULES data |
| --- | --- |
| **NC.state.excise** | taxKind excise; basis money.stateExciseTaxable; perUnit `{unitCents:50000,chargeCents:100,roundUnits:"up"}`; roundCents up. T1: **“one dollar ($1.00) on each five hundred dollars ($500.00) or fractional part thereof”**. Effective **1991-08-01** [T2]. |
| **NC.county.<FIPS>.land-transfer** | taxKind transfer; basis money.localTransferTaxable; perUnit `{unitCents:10000,chargeCents:100,roundUnits:"up"}`; roundCents up. Each county's act and current levy evidence control commencement. Round units up, not raw price × 1%. |

Group **NC.conveyance** adds components without replacement. Liability is seller-only, nonoverridable; customarySplit buyer 0, seller 1. Cite T1 and each act separately from F26 §8(i). negotiatedBuyerBpsFact references terms.stateExciseBuyerBps or terms.localTransferBuyerBps. **Either nonzero value intentionally raises RULES' Ask-title conflict.** Reimbursement cannot limit collector rights.

Fixture after Dare levy confirmation: **$400,000 state and local bases → $800 state + $4,000 Dare, all seller-paid.** Title confirms bases; no price substitution, mortgage subtraction or first-time waiver.

Authority is not an operative levy:

| County; FIPS | Authority; effective authority date | Current evidence and release treatment |
| --- | --- | --- |
| Camden; 37029 | [S.L. 1985-954 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-954.html), 1986-07-09; recording | [County Land Transfer](https://www.camdencountync.gov/436/Land-Transfer): **“1% Land Transfer Tax on the total consideration”**. |
| Chowan; 37041 | [S.L. 1985-881 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-881.html), 1986-07-03; recording | [County recording page](https://www.chowancounty-nc.gov/index.asp?SEC=%7BD9B86B00-6EDB-40AA-8BEC-01C05EADB248%7D&Type=B_BASIC&persistdesign=none): **“1% of the sale price.”** |
| Currituck; 37053 | [S.L. 1985-670 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-670.html), 1985-07-10; execution. [S.L. 1991-47](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1991-1992/SL1991-47.html) repealed sunset 1991-04-23. | [County tax rates](https://currituckcountync.gov/tax/tax-matters/): **“$1 per one-hundred dollars or fraction thereof”**. Updated 2026-07-01; resolution needed. |
| Dare; 37055 | [S.L. 1985-525 §2](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1985-1986/SL1985-525.html), 1985-07-01; execution | [County land transfer](https://www.darenc.gov/departments/tax-department/land-transfer-tax): **“1% of the total consideration or value.”** County gives 1985-09-01 authorization; resolution needed. Direct fetch 403. |
| Pasquotank; 37139 | [S.L. 1989-393 §§1–2](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1989-1990/SL1989-393.html), 1989-06-21; recording; referendum and resolution required | [County Tax Office](https://www.pasquotankcountync.org/tax-office/) links affidavit; [legislative analysis](https://webservices.ncleg.gov/ViewDocSiteFile/52326), 2011-03-03, records collections. Current rate and resolution needed. |
| Perquimans; 37143 | Same S.L. 1989-393; 1989-06-21; recording; referendum and resolution | [County land transfer](https://www.perquimanscountync.gov/land-transfer-tax): **“1% rounded up to the next dollar”**; remaining liens included. |
| Washington; 37187 | Same S.L. 1989-393; 1989-06-21; recording; referendum and resolution | **Unresolved levy.** Perquimans lists Washington, but [2011 legislative analysis](https://webservices.ncleg.gov/ViewDocSiteFile/52326) says referendum never passed. [Washington ROD](https://washconc.org/register-of-deeds/) has no current levy evidence. |

Checked **2026-11-12**. **Camden, Chowan, Currituck, Dare, Pasquotank and Perquimans remain unpriced** until adopted levy resolutions or ordinances establish commencement, supported by a current collector schedule or affidavit confirming rate and base. Certified county records count; enabling acts and page-update dates do not. Pasquotank also lacks a current rate. Washington needs referendum and levy evidence resolving the conflict; assert neither 1% nor zero.

Local bases include remaining liens. Title confirms bases and exceptions; state exemptions do not carry over. Unusual cases need separately sourced attestations.

### COST rows and assistance

Use COST's line shapes. State and county taxes retain RULES sources and seller liability. The buyer's due diligence fee goes to the seller; initial and additional earnest go to escrow. Confirm each signed amount, payment date, receipt and credit treatment. Credited deposits enter **D once**, never also C or K; unpaid deposits remain due before closing and paid ones show **Reported already paid**. Unknown credit or coverage stays a gap.

Fixture: **$400,000 price, 20% down, $5,000 costs, $3,000 diligence + $7,000 earnest credited → $75,000 settlement**. Unpaid deposits also show $10,000 due before closing. Keep LE precedence.

**Customary payers need a follow-up like PA RLT-115; Claude creates it after merge.** It supplies payer rules and **data/cost-payers/NC.json**. Until then: **Customary payer: Not on file · Ask your title company**. Actual figures do not prove custom.

Add **data/assistance-programs/NC.json** through COST RLT-49's strict catalog. Fixed copy: **You may qualify — check with NCHFA or a participating lender. Realti has not checked eligibility.** No eligibility intake or automatic credit.

| Program | Headline criteria and official source |
| --- | --- |
| [NC Home Advantage Mortgage](https://www.nchfa.com/home-buyers/buy-home/nc-home-advantage-mortgage) | First-time or repeat buyers; fixed-rate mortgage, assistance up to **3% of loan amount**. Income cap **$158,000**; credit **640**, manufactured **660**. NC principal residence within **60 days**; participating lender; eligible FHA, VA, USDA or conventional loan. No agency price ceiling; loan limits apply. |
| [NC 1st Home Advantage Down Payment](https://www.nchfa.com/home-buyers/home-buyer-mortgage-products/nc-1st-home-advantage-down-payment) | **$15,000** deferred 0% second. No principal-residence ownership for three years, or qualifying veteran or targeted-tract exception. County family-income limits; **$525,000** price and loan caps. Credit and occupancy as above. Do not substitute the $158,000 income cap. |
| [County income and price limits](https://www.nchfa.com/sites/default/files/2026-06/NCHomeAdIncomeandSalesPriceLimits.xlsx); [participating lenders](https://www.nchfa.com/home-buyers/find-lender) | Linked by NC 1st: **“For all Locks on or After June 15th, 2026”** (G6). Sheet `$15K (MRB) Income Limits`, B5:E104: county name, 1–2 income, 3+ income, price. Resolve names to FIPS; dollars ×100 maps to COST countyLimits. Set **effectiveFrom 2026-06-15 for locks**. Show both bands; collect no household size. |

Checked **2026-11-12**. Unknown county or cells: **County limits: Not on file · Ask an NCHFA participating lender**, with the official link.

COST RLT-49 must make effective-basis and lender copy data-driven in its shared renderer. NC shows **Effective for locks on or after <effectiveFrom> · Checked <checkedAt>** and NCHFA lender copy; PHFA retains reservations and PHFA copy. Use existing catalog criteria and source-period text, without a state branch or new catalog fields.

Both are subordinate debt forgiven **20% at each year-end 11–15**. Sale, transfer, refinancing or note conditions can require repayment; link subordination exceptions. No grant claim or combining $15,000 with 3%. Sources: [July Home Advantage guide](https://www.nchfa.com/sites/default/files/2026-07/NCHomeAdvantageMortgageProgramGuide.pdf) and [1st guide through September 17](https://www.nchfa.com/sites/default/files/2026-09/18/NC1stHomeAdvantageDownPaymentProgramGuide.pdf). The lock date governs limits only.

## Enrichment (RLT-77)

### NC OneMap

Endpoint: **https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1/query**. [Layer schema](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1) checked **2026-11-12**. Polygons are layer 1. All **100 counties and Eastern Band lands** participate; situs and attributes can be missing.

Register **nc.onemap** in **data/property-facts/registrations/NC.json** through PROP. Extend generic validation; coordinate **RLT-52** edits in lib/property-facts/sources.ts. Reuse parcel fact keys and source dates; preserve PA validation and listing and Census facts.

Use PROP's point-intersects query with explicit fields and no geometry. Require CORE county and one exact normalized situs and unit through OFFER. Missing or multiple matches stay no_match or ambiguous; no owner or fuzzy search.

| Selected fields | Mapping |
| --- | --- |
| parno, altparno, nparno, stcntyfips, cntyname, siteadd, sunit, scity, sstate, szip | Match identity and situs; retain only IDs and provenance afterward. |
| recareano, recareatx, gisacres | Prefer recorded acreage with clear units; otherwise label GIS acreage. Acres × 43,560 → parcelSqft; retain original measure. |
| parval, parvaltype, landval, improvval | Assessment and type; never sum components over a total. USD → cents; reject invalid or negative values. Unsupported zero is Not on file. |
| structyear, struct, multistruc, structno | Plausible primary-building year only; ambiguous structure → Not on file. |
| revisedate, revdatetx, reviseyear, sourcedate, sourcedatx, transfdate, sourceagnt | Preserve precision; not proof of tax year or recording completeness. |

**saledate is deliberately unused.** OneMap adds no sale, annual-tax or floor-area fact. COST gets parcel and assessment context, never inferred bases or proration. Drop owners, mailing data, legal descriptions and unknown fields before storage, logs or DTOs. Never outFields=*.

The [FAQ](https://www.nconemap.gov/pages/parcels) requests **quarterly** county updates; schedules vary. TTL **30 days**. Use a small reviewed manifest of [county transformation dates](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels_Transform_Dates/FeatureServer/0), without per-home fetches. Neither transformation dates nor catalog modification **2026-11-03** prove data-through. Checked means retrieval; unknown source dates stay missing.

[Terms](https://www.nconemap.gov/pages/terms), updated **2026-07-22**, permit free unrestricted use without written release, as-is. Keep county, Eastern Band and EPA credits and the requested citation: **NC OneMap (2019). North Carolina Department of Information Technology, Government Data Analytics Center, Center for Geographic Information and Analysis.** Keep the not-a-survey caveat; reuse PROP fallback.

### Stamp-derived sales belong to OFFER

Reuse **OFFER RLT-120 (66b)**, including its prepared-file and rights gates. RLT-77 adds no sale fact or DTO beyond OFFER's existing sales.comparables contract in PROP; OneMap never populates it. Label derived prices only in **OFFER's comparable-sales view**: **Consideration inferred from excise stamps**. Whole-dollar state stamps T>0 imply cents **[50000(T−1)+1,50000T]**. The issue's stamps ÷ 2 × $1,000 is the upper endpoint. $800 shows **$399,500.01–$400,000.00**, with source and as-of date. Reuse OFFER exclusions; retained county proceeds are not full stamps.

Bounded research on **2026-11-12** found no usable free machine-readable stamp feed for Camden, Chowan, Currituck, Dare, Pasquotank, Perquimans or Washington: their [parcel service](https://services7.arcgis.com/f8vjF7CsMeTPBIVC/arcgis/rest/services/Tax_Property_Information_view/FeatureServer/0), [sales notice](https://www.chowancounty-nc.gov/index.asp?SEC=A1BE8259-A760-4CA4-8A10-B63963D41603), [layout](https://currituckcountync.gov/wp-content/uploads/aa502nccur-parcel-layout.pdf), [download catalog](https://tax.darecountync.gov/downloads/), [parcel layer](https://services2.arcgis.com/0sC2n3LxYOcxBOg0/arcgis/rest/services/PasquotankCountyNC_20260101/FeatureServer/0), [property cards](https://www.perquimanscountync.gov/property-cards-and-gistax-maps) and [sale layer](https://services6.arcgis.com/hBMRLv0wWV0IhJ8I/arcgis/rest/services/Washington_Service/FeatureServer/9), respectively. Stamps, derivation, exports or reuse terms are unverified. ROD human lookup is the follow-up. Other **92 counties are unresearched**, not confirmed unavailable.

Mecklenburg uses [OFFER's shared preparation and source-rights contract](offer-options.md#prop-integration-and-prepared-files); RLT-120 still needs real file and rights proof. Missing cleared data shows **Comparable sales: Not on file · Ask your agent for recent comparable sales, or your county recorder for recorded transfers**.

## Readiness and re-checks

Add these context facts with effectiveAt as_of. They generate no empty tasks:

| ID; topic; scope | Effect and evidence |
| --- | --- |
| NC.disclosure.context; disclosure; state | fact disclosure_regime disclosure, D1–D4. |
| NC.sales.context; sale_prices; state | fact sale_price_publication limited. Explain **limited (stamp ranges)** under T1; no complete sales catalog or exact sale-price claim. |
| NC.property-regime.context; property_regime; state | fact property_regime other, P1. General entireties context. **Ask your attorney about how title will be held.** |

Context facts use pre_offer, agent, as_of and unknown effectiveFrom, with state-only conditions and no stage gate. No household title or funding determination.

| Readiness item | Owner and remaining evidence |
| --- | --- |
| rules | RLT-75: checked, permitted evidence and confirmation; F26 awaits LEGAL. |
| local_costs | RLT-76: all in-use scopes; six resolutions, Washington and payers remain open. |
| assistance | RLT-76 and COST RLT-49 supply the NC catalog and current county limits. |
| enrichment | RLT-77 supplies the reviewed OneMap registration and honest gaps. |
| mls | Owned elsewhere: **MLS RLT-19**, Canopy route per vision. |
| comps | Owned elsewhere: **OFFER RLT-120**, with legal clearance and unsupported-county gaps. |
| legal | Owned elsewhere: **LEGAL RLT-18**, including exact attorney copy, licensing and source rights. |
| buyer_agreement | RLT-75 and PLAN RLT-47; current law, pending proposal and NAR policy kept distinct. |

Use PA's report and RULES attestations. Review evidence completes readiness; stale sources reopen it.

Recheck **every July 1** through RULES RLT-39. Watch A1–A7, public forms and announcements, D1–D4, L1–L4, P1, AV-9, T1–T2, county levy records and collectors. Review forms before and on July 1; agency proposals monthly and before commencement. Never auto-confirm.

NCHFA uses COST's July review and monthly hashes of pages and workbook. Guides exceed RULES' 50-page cap: link them for human context and ingest shorter permitted sources. OneMap metadata and terms: quarterly and on change. OFFER: weekly preparation. No NC scheduler.

## Evidence register

Checked **2026-11-12**. Import needs permitted snapshots and locators; reconcile OAH failures and old footers.

| Key | Primary source, quote anchor and date basis |
| --- | --- |
| A1 | [OAH Chapter 58](https://reports.oah.state.nc.us/ncac/title%2021%20-%20occupational%20licensing%20boards%20and%20commissions/chapter%2058%20-%20real%20estate%20commission/chapter%2058%20rules.pdf), .0104(a),(c),(d): **“at first substantial contact”**, **“not later than the time one of the parties makes an offer”**. [G.S. 150B-21.3A periodic-review report](https://www.oah.nc.gov/21-ncac-58/open), comments open **2025-12-29–2026-03-06**: amendment **2021-07-01**, newer than chapter footer. |
| A2 | [NCREC update](https://bulletins.ncrec.gov/2021/12/): WWREA revision **2022-01-01**; [2021 introduction](https://bulletins.ncrec.gov/2021/03/): disclosure form mandatory **2021-07-01**. Use the disclosure, not the old brochure. |
| A3 | A1 chapter .0116(a),(b): **“no later than three banking days following the broker's receipt”**; history amendment **2015-07-01**, not buyer delivery. |
| A4–A7 | [May package](https://www.ncrealtors.org/wp-content/uploads/AgencyRulePackage-May2026.pdf); [July withdrawal](https://ncrecblog.com/commission-meeting-of-july-15-2026/); [September decision](https://ncrecblog.com/commission-meeting-of-september-23-2026/): **“The proposed effective date is July 1, 2027.”** [October](https://ncrecblog.com/commission-meeting-of-october-21-2026/) and [November](https://ncrecblog.com/november-2026-updates/) checked, no final commencement. |
| F25–F27 | Links above; F26 §§1(d),(f),(i),6(a),22: **“due on the Effective Date”**, **“within five days”**, **“next banking day”**. July 2026; verify surviving text and transition. |
| D1 | [G.S. 47E-4](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-4.html): **“shall furnish to a purchaser a residential property disclosure statement”**. [S.L. 2014-120 §49](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2013-2014/SL2014-120.html): **2015-01-01**; [2025-25 §§29,161](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2025-2026/SL2025-25.html) technical change **2025-06-26**. |
| D2 | [G.S. 47E-4.1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-4.1.html): **“shall furnish to a purchaser a mineral and oil and gas rights mandatory disclosure statement”**; S.L. 2014-120 §49(b), **2015-01-01**. |
| D3 | [G.S. 47E-5](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-5.html): **“whichever occurs first”**, **“The end of the third calendar day”**, **“Settlement or occupancy”**; **2015-01-01**. Rights go to attorney. |
| D4 | [47E-1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-1.html): 1–4 dwelling units; [47E-2](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_47E/GS_47E-2.html): (a) chapter exceptions versus (b) residential-only exceptions. **2015-01-01** regime. |
| L1 | [84-2.1](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_84/GS_84-2.1.html): **“with or without compensation”**, **“abstracting or passing upon titles”**. Technical text **2025-06-26**, S.L. 2025-25 §§29,161. |
| L2 | [APAO 2002-1](https://www.ncbar.gov/for-lawyers/ethics-and-governing-rules/ethics-opinions/opinions/authorized-practice-advisory-opinion-2002-1/), Opinions 1–2: **“a lawyer must provide the necessary legal services”**. Revised **2012-01-26**. |
| L3 | [58-26-1(a),(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_58/GS_58-26-1.html): **“obtained the opinion of an attorney, licensed to practice law in North Carolina”**. Read with L2; historical commencement unknown. |
| L4 | [G.S. 45A-4(a)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_45A/GS_45A-4.html): **“shall not disburse any other funds”**, **“until the deeds, deeds of trust, and other required loan documents have been recorded”**. [S.L. 2021-93 §§1,15](https://ncleg.gov/EnactedLegislation/SessionLaws/HTML/2021-2022/SL2021-93.html), **2021-07-22**. Recording fees and excise are excepted. |
| H1–H2 | [105-277.1(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_105/GS_105-277.1.html): **“up to and through June 1”**; [2026 AV-9](https://www.ncdor.gov/2026-av-9-securedpdf/open), revision **5-25**: **“This application must be filed by June 1st to be timely filed.”** Common-deadline basis **2009-07-01**, [S.L. 2009-445 §22(b)–(d)](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2009-2010/SL2009-445.html).  |
| T1–T2 | [G.S. 105-228.28–30](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/ByArticle/Chapter_105/Article_8E.html): **“The transferor must pay the tax”**; [S.L. 1991-689 §§338,357(11)](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/1991-1992/SL1991-689.html), rate and base **1991-08-01**; exemptions need their own evidence. |
| P1 | [G.S. 41-56](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_41/GS_41-56.html) and [41-58](https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_41/GS_41-58.html): **“Spouses shall have an equal right to the control, use, possession, and income”**. Former 39-13.6 was recodified by [S.L. 2020-50 §1](https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2019-2020/SL2020-50.html), effective **2020-06-30**. Recodification date, not original doctrine. |
| G1 | [49 CFR 71.4](https://www.ecfr.gov/current/title-49/subtitle-A/part-71/section-71.4), and CORE Census; geography only. |

## Verification and PR plan

Each suite names **docs/specs/state-nc.md**; start with its failing test. Reuse upstream fixtures and guards, never a live database or paid call. All rows require CORE **RLT-34 and RLT-35**, RULES **RLT-36, RLT-104 and RLT-37**, and consume **RLT-114 (36c)** without adding a taxes localTopic.

Step integration uses PLAN **RLT-44, RLT-45, RLT-110, RLT-111, RLT-46**; DEAL **RLT-58 and RLT-59** own dates; ROOM **RLT-65** owns questions. No mail dependency.

| PR; additional dependencies | Changes | First failing test and proof | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-75: NC rules.** RULES RLT-38; **LEGAL RLT-18**. | Pack, declarations, calendar and copy. Pending task and fixed or relative diligence rows. | tests/state-rules/state-nc.test.ts: **“A Confirmed pending explanation cannot satisfy operative coverage.”** Check its shape, edition gates, distinct diligence elections, fee due versus delivery, earnest timing, disclosures, attorney copy and missing facts. F26 cannot be Confirmed without permission and quotes. Reuse DEAL timing examples; cover 2028. | **No DDL.** Owner reviews dry-run and imports, checks and confirms rules; LEGAL clears public-form storage and quotation first. |
| **RLT-76: NC costs.** RLT-75; RULES RLT-38; COST **RLT-48 and RLT-49**. | Tax rows, levy evidence, NC assistance and workbook limits. Payer follow-up owns data/cost-payers/NC.json. | tests/state-rules/state-nc-costs.test.ts: **“Washington is neither 1% nor zero without levy evidence.”** Prove six unpriced counties, sourced Dare fixture, rounding, allocation conflicts, closingPlanned, deposits once, gaps and may-qualify copy. Check workbook cells and lock date. | **No DDL.** Owner reviews evidence and confirms usable data. Unresolved counties and payers keep readiness open. |
| **RLT-77: OneMap.** PROP **RLT-54**; coordinate **RLT-52** registration edits. Shared sales: **OFFER RLT-120**, after RLT-66a. | OneMap adapter and registration. RULES dependencies supply pack evidence only; no live ingestion requirement. Sales remain OFFER's. | tests/property-facts/state-nc.test.ts: **“OneMap supplies sourced facts without people, prices or invented taxes.”** Test matches, dates, bounds, failures, races and national-only fallback. Shared OFFER test: **“$800 stamps show a derived range, never exact $400,000.”** OneMap emits no sale fact; preserve OFFER's shared DTO. | **No DDL.** Reuse PROP storage; no key or account. Owner reviews terms; OFFER gates sales activation. |

## Open questions for the owner

- **Public Form 2-T evidence:** recommend LEGAL RLT-18 clear storage and quotation. Diligence and earnest remain below Confirmed without permitted snapshots and quotes; links and paraphrases leave operative gaps. No license purchase.
- **Mecklenburg rights:** retain [OFFER's existing source-rights question](offer-options.md#open-questions-for-the-owner).

No new spending or privacy intake. Existing RULES live-AI gates apply. Evidence gaps and the shared window limitation are engineering work.
