# Maryland state guide

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes implementation. |
| **Spec path** | `docs/specs/state-md.md` |
| **Product** | realti |
| **Tracking** | [RLT-16](https://linear.app/jongodb/issue/RLT-16), P3 MD; outcomes [RLT-72](https://linear.app/jongodb/issue/RLT-72), [RLT-73](https://linear.app/jongodb/issue/RLT-73), [RLT-74](https://linear.app/jongodb/issue/RLT-74). Full issue descriptions checked 2026-11-12. |
| **Depends on** | [Vision](product-vision.md), State guides, Property facts, Cash to close, P3 MD; Principles 7, 8, 10–12; [CORE](deal-model.md), [RULES](state-rules.md), [PA](state-pa.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PROP](property-facts.md), [DEAL](deal-timeline.md), [DOCS](documents.md), [ROOM](deal-room.md), [OFFER](offer-options.md), [CI](ci-hardening.md). |
| **Scope** | Maryland pack data, the 24-jurisdiction cost inventory, MMP references and optional enrichment. No Maryland evaluator, tax calculator, timeline, intake, mailer or source-ingestion engine. |

## Problem

Maryland buyers need to distinguish representation from disclosure, complete-package receipt from upload, statutory review windows from contract terms, and a buyer's exemption from a tax disappearing altogether. County tables alone cannot establish municipal coverage or today's rates. A parcel record cannot establish eligibility, a current tax bill or school enrollment.

Maryland is data in the engine established by RULES and PA. This spec defines the three MD outcomes without changing their upstream contracts. Research is not a loaded pack, a passing independent check, Confirmed status or public readiness.

## Existing interfaces and decisions

At main **4d42d65**, CORE/RULES/PROP, Census and Property facts exist; Plan/Deal commands do not. Read RLT-34's `feature/rlt-34-deal-commands` (**a0f0871**) and RLT-37's `feature/rlt-37-source-ingestion` (**7ff8714**); neither is assumed merged. Reuse their guards/commands, registered ingestion and PROP's existing panel/continuation.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Use `data/state-packs/MD/<release>.json`, schemaVersion 1, and PA's import/review/coverage workflow unchanged. | Principle 11; no MD route, enum of transaction keys or calculator branch. |
| Ship statutory review windows as cited, undated tasks. | DEAL already requires this fallback for bounded rights and the unresolved Maryland counting conflict. |
| Keep tax, recordation and legal allocation separate. | A buyer paying $0 does not mean no tax; negotiated local allocation cannot override mandatory state liability. |
| Preserve FY2026 as a dated inventory, with a current-evidence gate. | Its fiscal-year label cannot establish rates for a November 2026 closing. |
| Reuse OFFER's Parcel Points registration and disabled Socrata candidate. | Parcel, assessment and transfer facts must not create another fetch/cache path to the same inventory. |
| Keep unavailable attendance data visibly unavailable. | A historical schema or URL containing 2026 cannot prove current assignments, rights or school year. |
| Read only positive property fields; retain each record's dates. | Principle 10 excludes owner/occupancy data, and a service-modified date is not a property's as-of date. |
| Use COST's program catalog and privacy/freshness behavior. | MMP needs reference rows, not an eligibility engine or another financial profile. |

## Pack contract and observable behavior

Candidate: MD release 1, schemaVersion 1, fixtureOnly false, rule versions 1. Reuse RULES/PA identities, declarations, evidence, import/check/review and RULES 36c unchanged. Readiness starts pending. Import resets review/status; RLT-72 requires an actual passing independent check and owner confirmation of every required rule/effective date. Drafting off does not bypass checking.

Keep RULES' badges, provenance, warnings and **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Missing facts show **Not on file** and whom to ask. Source changes warn on pinned history; retrieval dates never become effective dates.

PLAN owns pre-offer Steps/gaps; DEAL owns Deal Steps/dates. Tasks below have null due/counting fields until an explicit shared date-setting action; entered dates are reminders, not computed cancellation deadlines. NOTIFY alone mails; DOCS owns signed private copies; ROOM owns professional answers. No automatic notice, payment or professional assignment. Household completion and CORE/ROOM access remain unchanged; family receives public facts, no Plan/private money/Documents.

### Statewide rule inventory (RLT-72)

Prefix IDs with `MD.`. Unless stated: scope `{state:"MD"}`, authorityKind law, effect task, `effectiveAt:"as_of"`; conjoin the state and indicated `terms.stage` condition. The role is `askRole` and initial Step owner, with no assigned person. Each row's statement is original product copy. Source keys refer to the evidence register; **all research verified 2026-11-12**. Effective dates identify the cited version/provision, not the original beginning of every duty.

| ID; topic / phase / role | Declared applicability | Statement, timing and source excerpt | Effective basis |
| --- | --- | --- | --- |
| `agency.disclosure`; buyer_agreement / pre_offer / agent | licenseeInvolved=true; pre_offer | Review **Understanding Whom Real Estate Agents Represent** and representation. Written disclosure by first scheduled face-to-face; initial remote seller-agent contact also discloses through that medium. Existing written-agreement and conspicuous open-house notice exceptions apply. Quote: “not later than the first scheduled face–to–face contact” [A1,A5]. No day period. | **2016-10-01**, Ch.311 §2 [E1]. |
| `agency.buyer-agreement`; buyer_agreement / pre_offer / agent | pre_offer; agentRelationship considering/represented/showing_only | Review written buyer brokerage agreement before buyer-representation services, including touring in that capacity. Nonagency touring-only agreement cannot establish buyer representation; unrepresented seller-agent/subagent/open-house access is distinct. Review services/end/pay/third-party-payment/cancellation. Quote: “a written agreement between a broker and a client” [A2,A4]. No default term/commission. | Definitions **2019-10-01** [E2]; current agreement content **2024-10-01** [E3]. Combined rule uses later date, pins both. |
| `escrow.verify`; periods / under_contract / agent | under_contract; brokerHoldsDeposit=true | Confirm broker's prompt handling/separate trust deposit within **7 business days after both parties accept**, except authorized contrary written directions. Quote: “7 business days after the acceptance of a contract of sale by both parties” [A3]. Anchor events.contractAccepted; not buyer delivery/office receipt. Undated pending applicable calendar evidence. | **2001-10-01**, Ch.228 §2 [E4]. |
| `disclosure.review`; disclosure / pre_offer / agent | pre_offer; disclosureStatuteApplies=true | Review disclosure **or disclaimer**, including known latent defects, by contracting; land-installment/options before buyer execution. Single-family property with ≤4 single-family units; §10-702(b)(2) exceptions require confirmation. Quote: “on or before entering into a contract of sale” [D1]. No period. | Current section **2013-07-01** [E5]. |
| `disclosure.late-review`; periods / under_contract / attorney | under_contract; disclosureStatuteApplies=true; windowStillRelevant=true | Verify written rescission before receipt or **5 days following receipt**, subject to lender-application notices (h)(2), ending at the earlier of closing/occupancy (k). Anchor events.disclosureReceived; late means after events.contractEffective. Missing receipt preserves the question. Quote: “within 5 days following receipt of the disclosure or disclaimer statement” [D1]. Counting unresolved below, no timer. | Current version **2013-07-01** [E5], not original five-day enactment. |
| `condo.resale-review`; periods / under_contract / attorney | under_contract; home.condo=true; condoResaleApplies=true; windowStillRelevant=true | Confirm **7 days following all required resale information**, ending at closing. Anchor events.condoPackageReceived, not upload; package differs for <7 units. Exclude developer initial/nonresidential/foreclosure transactions; ordinary delivery ≥15 days before closing is separate. Quote: “within 7 days following receipt of all of the information” [D2]. Counting unresolved, no timer. | **2024-10-01**, Chs.291/292 [E6]; complete-package asbestos change. |
| `hoa.initial-review`; periods / under_contract / attorney | under_contract; home.hoa=true; hoaDisclosureApplies=true; hoaInitialWindowApplies=true; windowStillRelevant=true | Verify **5 calendar days after all MHAA information**, if not received ≥5 calendar days before contract. Anchor events.hoaPackageReceived. Resales, or initial sales in ≤12-lot developments, for residential occupancy/rental; delivery by contract or within 20 calendar days after it. §11B-108 covers missing disclosure/settlement/foreclosure. Quote: “after receiving all of the MHAA information” [D3,D4]. | Current §11B-106 **2019-07-01** [E7]; window predates technical amendment. |
| `hoa.change-review`; periods / under_contract / attorney | under_contract; home.hoa=true; hoaDisclosureApplies=true; hoaAdverseChangeApplies=true; windowStillRelevant=true | Verify **3 calendar days after receipt** of mandatory-fee/payment change >10% or substantial material amendment adversely affecting buyer; settlement ends right. Anchor events.hoaChangeReceived; not every update qualifies. Quote: “3 calendar days to cancel this contract” [D3,D4]. No automatic refund/notice. | §11B-106 **2019-07-01** [E7]; pin §11B-108 too. |
| `title.choice`; buyer_agreement / pre_offer / title | pre_offer; singleFamilyContractByLicensee=true | Confirm buyer choice of title insurer, settlement/escrow provider, lender/title lawyer. Licensee-submitted single-family contract needs bold notice; omission alone does not invalidate. Quote: “the buyer has the right to select” [A6]. No deadline/referral. | Current numbering **1994-02-28**, Ch.3 §13 [E8]. |
| `tax.first-time-review`; taxes / closing / title | under_contract or closing | Confirm first-time **Maryland** status, occupancy, grantees/affidavits before COST treatment. Quote: “the transfer tax shall be paid entirely by the seller” [T1]. Review Step, separate tax effect below; no eligibility conclusion. | Current wording **2013-07-01**, Chs.531/532 [E9]. |

Add `disclosure.scope` (pre_offer / attorney, disclosureStatuteApplies=false): **Confirm the disclosure exception and other duties with your attorney**, same D1/date. Unknown is not false. Late disclosure intentionally has no `after` gate that would hide pre-receipt rights.

Reuse PA's declared negotiated task rows `contract.inspection`, inspection-response, mortgage-commitment, appraisal, deposit-delivery and title-order, with the same gates/roles and actual MD contract evidence (A2/D5), no PAR clauses/defaults. Supporting tasks: `contract.review` (under_contract / agent) confirms signed form/edition and negotiated terms through DEAL/DOCS; `settlement.prepare` (funding / closing / title) distinguishes settlement, funding, recording and keys. `homestead.ask` (taxes / post_close / title, primaryResidence=true) links [SDAT guidance](https://dat.maryland.gov/realproperty/Pages/Maryland-Homestead-Tax-Credit.aspx) and TP §9-105 [H1], without computing eligibility, filing deadline or future tax. No members-only form text/defaults.

Supporting explanations may have visibly unknown effective dates; they fill no operative rate/deadline gap. Map document codes to DOCS' existing categories; identifiers grant no access.

### Declarations, counting and RULES open items

Reuse PA's `terms.stage`, licenseeInvolved, brokerHoldsDeposit and national facts. MD's `terms.agentRelationship` enum is none/considering/represented/showing_only; contractFormCode is enum other and contractEdition text maxLength 80, no ASR default. Grouped keys use their first key's namespace. Declarations are pack data; never change an existing MD key's meaning.

| Declared keys | Type / role and meaning |
| --- | --- |
| `terms.disclosureStatuteApplies`, `windowStillRelevant`, `condoResaleApplies`, `hoaDisclosureApplies`, `hoaInitialWindowApplies`, `hoaAdverseChangeApplies` | Separate booleans, attorney. Reported professional confirmation covers exceptions, complete receipt, prior delivery, lender notices, settlement/occupancy and materiality as appropriate. No personal narrative. |
| `terms.singleFamilyContractByLicensee`, `initialSale`, `deferredWaterSewerApplies`, `localNoticeApplies` | Separate booleans, title; disclosure/notice scope, not PROP inference. |
| `terms.improvedResidential`, `taxSale` | Booleans, title. Tax-sale exception is separate from property type. |
| `terms.stateTransferBuyerBps`, `countyTransferBuyerBps`, `recordationBuyerBps` | Integers 0–10000, title; independent negotiated components. Montgomery subcomponents share only the expressly confirmed allocation for that single recordation levy. |
| `taxAttestations.mdFirstTimeBuyer` | Enum eligible/ineligible/unknown, title; full TP §13-203 conditions, not national firstTimeBuyer or MMP status; local allocation separately gates RP §14-104/tax-sale scope. |
| `money.consideration`, `countyTransferTaxable`, `recordationTaxable` | Money, integer cents 0–9007199254740991, title. Independently confirmed bases; never auto-copy listing price, loan, assessment or recorded sale. |
| `events.contractEffective`, `contractAccepted`, `disclosureReceived`, `condoPackageReceived`, `hoaPackageReceived`, `hoaChangeReceived`, `closingPlanned`, `closing`, `occupancy` | Event shape from RULES, agent except complete association receipts (attorney) and closing/occupancy (title). `countsFromKey` is respectively contract_effective, contract_accepted, disclosure_received, condo_package_received, hoa_package_received, hoa_change_received, closing_planned, closing, occupancy. Actual receipt is not upload. |

Local topics declare only necessary bounded keys/askRole. PLAN alone writes facts; unknown stays unknown. `countyTimeZones` maps the table's 24 FIPS to **America/New_York**, [49 CFR §71.4](https://www.ecfr.gov/current/title-49/subtitle-A/part-71/section-71.4); retain RULES' unknown-zone handling.

**Open for RULES:** preserve DEAL's [MD counting conflict](deal-timeline.md#day-counting-and-public-evidence). [GP §1-302](https://mgaleg.maryland.gov/2026RS/Statute_Web/ggp/1-302.pdf) excludes the anchor and intermediate Sundays/legal holidays for short statutory periods. HOA expressly says calendar days; disclosure/condo say days. RULES must resolve controlling authority/calendar before automation; its old five-calendar-day fixture is not statutory proof. Reuse DEAL's exact imported [GP §1-111](https://mgaleg.maryland.gov/2026RS/Statute_Web/ggp/1-111.pdf) calendar, without another MD holiday list.

Schema 1 cannot express `min(receipt + period, closing/occupancy/lender termination)` or HOA's five-days-before-contract comparison. Use reviewed applicability booleans and undated tasks. Future bounded calculations require a generic RULES change; RLT-72 can confirm accurate legal explanations without it. Broker business-day handling also needs applicable calendar evidence, distinct from contractual buyer delivery.

**2025–2026 review:** MGA's Statutes Affected indexes for [2025](https://mgaleg.maryland.gov/mgawebsite/Laws/StatutesAffected?archived=True&statuteValue=grp&ys=2025RS) and [2026](https://mgaleg.maryland.gov/mgawebsite/Laws/StatutesAffected?archived=True&statuteValue=grp&ys=2026RS) list introduced bills as well as chapters. Proposed HB449 (2025)/SB332 (2026) condo insurance changes are not proof of enacted changes; the checked §11-135 still supplies the quoted seven-day rule. Matching BOP/TP indexes and consolidated PDFs establish no enacted 2025–2026 change to the required agency/escrow/rescission/state-transfer provisions. RP §14-117's notice index changed under Chs.508/509 of 2025 (wholesaling disclosure reference); TP §9-105 has Chs.718/719 of 2026 affecting homestead provisions. RLT-72 checks current consolidated text plus enacted chapters, not a proposed bill's advertised effective date. The public MREC notice [A5] is revised **2025-10-14**; pin that edition separately from statutory effectiveness. These changes grant no automatic deadline or homestead estimate.

## Local coverage and costs (RLT-73)

RLT-35's current address-key-aware Census DTO supplies county, subdivision, place/CDP classification, placeStatus, tract and districts. No typed county, postal-city or SDAT override. Baltimore City **24510** differs from Baltimore County **24005**; CDP is not incorporated municipality.

Use PA's privacy-safe coverage report over every saved home and active Deal property; unresolved/stale geography and an unmeasured inventory remain gaps. RULES 36c `coverage.localTopics` requires disclosure at **countyFips and placeGeoid**, including its existing not_in_place treatment. County coverage cannot certify municipal research; CDP not-applicable needs evidence.

RP §14-117 [D5] requires initial/deferred-water-sewer and recorded-covenant resale notices, allowing substantially similar local requirements; its bounded five-day remedy also stays an attorney task. County rows must cover Prince George's private-assessment/impact-fee, Charles/St. Mary's agricultural and Anne Arundel enforcement notices where applicable, plus sourced critical-area/military geographic exceptions. PROP flags establish none of these. Actual county/municipal ordinances still need research; D5 is not exhaustive coverage.

Missing local coverage creates PLAN's single gap Step: **Local rule not on file: ask your title company**. Keep statewide guidance and COST's **Known costs subtotal**. Household completion changes no coverage. `coverage.taxes` retains RULES' exact scopes and evidenced zeros; county zero proves nothing about place/district/tract/excise.

### DLS FY2026 inventory

Each row's source is **[T3], physical p.3, FY2026 columns**, verified **2026-11-12**. Recordation is **dollars per $500 or fraction** [T4]; county transfer adds to state. Preserve source/date on every component.

Source period: **2025-07-01–2026-06-30**, not original rate enactment. FY2026-only versions end `effectiveTo=2026-07-01`; RLT-73 must establish actual commencement/current continuation with collector/enactment evidence for later closings. The guessed FY2027 URL returned 404 on 2026-11-12; retrieval cannot extend the period.

| Jurisdiction | County FIPS | Recordation $ / $500 | County transfer |
| --- | --- | ---: | ---: |
| Allegany | 24001 | 3.50 | 0.5% |
| Anne Arundel | 24003 | 3.50 | 1.0%; 1.5% on transactions ≥$1 million |
| Baltimore City | 24510 | 5.00 | 1.5% |
| Baltimore County | 24005 | 2.50 | 1.5% |
| Calvert | 24009 | 5.00 | 0.0% |
| Caroline | 24011 | 5.00 | 0.5% |
| Carroll | 24013 | 6.50 | 0.0% |
| Cecil | 24015 | 4.10 | 0.5% |
| Charles | 24017 | 7.00 | 0.5% |
| Dorchester | 24019 | 5.00 | 0.75% |
| Frederick | 24021 | 7.00 | 0.0% |
| Garrett | 24023 | 3.50 | 1.0% |
| Harford | 24025 | 3.30 | 1.0% |
| Howard | 24027 | 2.50 | 1.25% |
| Kent | 24029 | 3.30 | 0.5% |
| Montgomery | 24031 | Varies; tiers below | Varies; residential bands below |
| Prince George's | 24033 | 2.75 | 1.4% |
| Queen Anne's | 24035 | 4.95 | 0.5% |
| St. Mary's | 24037 | 4.00 | 1.0% |
| Somerset | 24039 | 3.30 | 0.0% |
| Talbot | 24041 | 6.00 | 1.0% |
| Washington | 24043 | 3.80 | 0.5% |
| Wicomico | 24045 | 3.50 | 0.0% |
| Worcester | 24047 | 3.30 | 0.5% |

Charles rose **$5 → $7** between the two FY columns. DLS lists only Montgomery/Anne Arundel transfer/recordation footnotes, **no municipal add-ons**. Absence is not zero: research in-use municipalities/exemptions. Exclude its income, hotel, amusement and annual property-tax columns.

### COST rows, allocation and exemptions

Use COST RLT-48/PLAN/RULES and LE precedence unchanged. As PA, tax effects select `events.closingPlanned` through `effectiveAt`/`effectiveDateEvent`; no silent substitution of actual closing. IDs: `MD.state.transfer`, `MD.county.<FIPS>.transfer`, `MD.county.<FIPS>.recordation[.<part>]`; groups MD.transfer/MD.recordation. Never add a levy's total to its parts.

| COST data | RULES representation and conditions |
| --- | --- |
| State transfer | `money.consideration`, rate **1/200 (0.5%)**, half_up estimate cents, source T1, current wording effective **2013-07-01** [E9]. Consideration includes assumed debt as the statute provides; title confirms the base. |
| County transfer | `money.countyTransferTaxable`; exact rational percentage from T3 plus actual effective evidence; sourced fixed zeros. Anne Arundel uses disjoint rate variants 1/100 or 3/200, selected by title-confirmed `terms.anneArundelTransferBand` enum below_one_million/at_least_one_million/other. Classification uses gross transaction total, not a reduced taxable base; unknown/other stays a gap. |
| County recordation | `money.recordationTaxable`, `perUnit{unitCents:50000,chargeCents:<table dollars × 100>,roundUnits:"up"}`. No percentage approximation at odd-dollar bases. T4 supplies the unit; the county supplies rate, instrument scope, exemptions and effective date. |
| Ordinary deed allocation | T2, RP §14-104(b): legal presumption half buyer/half seller, **overridable by express agreement/law**, not an unsourced custom. `liability` carries that sourced split and overridable flag; `customarySplit=null` unless separately sourced. Each component has its own negotiated BPS key. Mortgages/deeds of trust are outside this presumption; confirm instrument treatment/duplicate tax with title rather than adding the deed's tax twice. |
| First-time state treatment | Reuse RULES' **mdFirstTimeBuyer** reduction to **1/400 (0.25%)**, with mandatory seller-only `liabilityOverride`, overridableByAgreement false [T1]. Eligible professionally confirmed attestation, improved residential property and primaryResidence true are all required. This is not a waiver of the levy. |
| First-time local allocation | T2 §14-104(c): qualifying local transfer/recordation costs default entirely to seller, **overridable by an express agreement**; tax-sale exception applies. The eligible attestation plus `terms.taxSale=false` gates each component's `creditCents:0` adjustment plus seller-only liabilityOverride with overridableByAgreement true. This existing neutral adjustment changes allocation only; label it **First-time buyer allocation**, never county tax exemption. No local rate reduction is inferred. |

TP attestation means no previous **Maryland principal residence**, intended principal occupancy, improved residential property, all grantees qualifying or permitted nonoccupying purchase-money co-makers/guarantors, and required sworn statements (agent: diligent inquiry). Local allocation additionally gates `terms.taxSale=false`; that exception does not change state eligibility. No names/history/affidavits in public data. National/MMP first-time answers do not qualify. Unknown keeps ordinary amounts/possible unconfirmed relief; exemption or mandatory-allocation conflicts remain gaps.

At $400,000 the ordinary state levy is **$2,000**; eligible treatment is **$1,000, buyer $0 / seller $1,000**, replacing the ordinary presumption. A contradictory negotiated state split creates a gap. County levies/allocation remain separate. Unsourced title/proration customs stay Not on file; assessment never becomes a closing-tax base or future bill.

**Montgomery:** [§52-16B and its effective note](https://codelibrary.amlegal.com/codes/montgomerycounty/latest/montgomeryco_md/0-0-0-150655), effective **2023-10-01**, and the [Finance worked examples](https://www.montgomerycountymd.gov/Finance/Resources/Files/Recordation_Tax_New_Tier_Examples.pdf), both checked 2026-11-12, establish marginal recordation slices: first $500,000 **$4.45/$500**; next $100,000 **$6.75**; next $150,000 **$10.20**; next $250,000 **$10.78**; excess over $1 million **$11.35**. Principal-residence relief exempts the first $100,000 subject to the individual/occupancy conditions, without shifting higher gross-consideration thresholds. It is distinct from first-time state treatment.

Use **five additive perUnit components**; RULES brackets cannot contain perUnit. Ordinary mode uses gross base with each slice's subtractCents/capCents. Principal-residence mode instead requires five title-confirmed net bases `money.montgomeryRecordationBand1`–`Band5` (same money bounds); relief reduces slice 1 without moving higher gross thresholds. Disjoint variants use title-confirmed enum `terms.montgomeryRecordationBasis` ordinary/principal_residence/other. Unknown/other/missing slice is a gap. This avoids a second exemption alongside first-time allocation. Test Finance #5/#6: **$675,000 → $6,440 principal residence / $7,330 ordinary**, every threshold and fractional $500; no MD calculator.

For Montgomery improved-residential transfer, the county's [July 24, 2025 Council packet, p.7](https://montgomerycountymd.granicus.com/MetaViewer.php?event_id=16548&meta_id=199523&view_id=169) gives whole-base rates **0.25% below $40,000; 0.5% from $40,000 to below $70,000; 1% at/above $70,000**. Use whole_base bands against title-confirmed gross consideration and residential classification. DLS also includes nonresidential/agricultural variation; those remain explicit scope gaps, not the residential rate. The packet does not establish these bands' enactment dates: obtain the cited County Code/enactment before making the row operative. DLS Varies never becomes a guessed 1% default.

## Maryland Mortgage Program (RLT-73)

Add `data/assistance-programs/MD.json` in COST RLT-49's exact catalog/source shapes; no eligibility matching/questionnaire. Null effectiveFrom where the page supplies none; checkedAt **2026-11-12**. Empty initial countyLimits shows official limits and **County limits: Not on file · Confirm with an MMP participating lender**, never PHFA bands.

Every card says **You may qualify. Confirm eligibility and current availability with an MMP participating lender.** Fixed order below; no rankings, filtering, funding/rate promise or COST subtraction. [General eligibility](https://mmp.maryland.gov/learn-about-buying-home/loan-eligibility) includes principal residence, income/purchase limits, lender/insurer approval and education/product rules. MMP's usual three-year first-time definition differs from tax law; targeted-area/veteran exceptions need lender review.

| Catalog record / official link | Headline reference, paraphrased; all say “may qualify” |
| --- | --- |
| [1st Time Advantage](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage), mortgage | First-time/exceptions; Direct has no MMP DPA, 6000 has a deferred 0% $6,000 second lien, and 3%/4%/5% products use percentages of the **first mortgage**, not price. HomeStart lists 6% for income at/below 50% AMI. These are loans with terms, not unconditional grants. |
| [Flex](https://mmp.maryland.gov/home-loans/mmp-flex-loans), mortgage | First-time or repeat buyers; Direct has no MMP DPA, 6000 and 3% offer deferred 0% seconds. Lender, education and income/purchase conditions apply; no other real property at closing. |
| [Partner Match / down payment assistance](https://mmp.maryland.gov/home-loans/down-payment-assistance), assistance | Eligible approved-partner assistance with Advantage 6000 or Flex 6000 may receive up to $2,500 matching assistance. No employment inference or automatic stacking. |
| [SmartBuy](https://mmp.maryland.gov/home-loans/maryland-smartbuy-loan), assistance | Eligible student-debt borrowers; public page lists at least $1,000 debt, minimum 720 credit score, full payoff for at least one borrower, and up to 15% of price capped at $25,000, subject to its loan/forgiveness terms. Display public criteria only; collect no debt, score or underwriting documents. |
| [HomeAbility](https://mmp.maryland.gov/home-loans/homeability-loan), mortgage | Public disability/caregiver and income conditions; link the official financing and documentation rules. No disability, family, income or benefit questions in Realti. |
| Specialty references, directory | [FHA 203K Limited](https://mmp.maryland.gov/home-loans/fha-203k-limited-loan) (purchase/eligible rehabilitation); [UPLIFT](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage/mmp-uplift) (eligible properties); [First Homes for First Responders and Teachers](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage/first-homes-first-responders-and-teachers); [Montgomery specialties](https://mmp.maryland.gov/home-loans/montgomery-county-specialty-products); [Prince George's Pathway to Purchase](https://mmp.maryland.gov/home-loans/pathway-purchase-prince-georges-county). Separate directory records, county-scoped only where the official product is county-limited. Link current terms rather than adding another maxima table. |

Link [official lenders](https://mmp.maryland.gov/lenders-and-partner-listings/search-lender-directory) and [resources/limits](https://mmp.maryland.gov/resources-lenders), with no referrals, leads or interest tracking. Other local programs: **Local assistance programs: Not on file · Ask your lender or housing counselor**.

Inherit COST's monthly hash/July human review and exact suppression behavior: changed/failed sources or missed human review hide affected numeric/eligibility details, preserving names/links; disabled/overdue automation warns. No MD scheduler or display branch.

## Enrichment adapters (RLT-74)

Extend OFFER RLT-66a's source identities/loader in `data/property-facts/sales/sources.json`: **Parcel Points primary; Socrata ed4q-f8tm disabled** under its existing anonymous-access gate. Parcel, assessment and transfer share one matched account/result, source row, lease/cache and **24-hour** source refresh. No second `md.sdat` client/host registration. Optional PROP adapters own typed positive projections; MD stays registration data.

Verified **2026-11-12**: supplied geodata.md.gov returned 503; OFFER's [canonical service](https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer) and [layer 0 Parcel Points](https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0) returned metadata/selected-field queries. Layer **1 Tax Maps is raster; 2 Tax Map Grids is not parcels**. Neither supplies parcel assessments/transfers.

### Parcel Points fields and consumers

Reuse OFFER's situs/unit matching, suffix mapping and ambiguity handling. `/0/query` uses explicit outFields, returnGeometry=false, f=json and bounded count/second-match sentinel; comps retain OFFER's bounded spatial query. Preserve account leading zeros; validate address/ZIP/unit. No owner lookup, nearest-point guess or second geocoder.

| Selected fields | Projection / consumer |
| --- | --- |
| `ACCTID`; `ADDRESS,STRTNUM,STRTDIR,STRTNAM,STRTTYP,STRTSFX,STRTUNT,CITY,ZIPCODE` | Account string and transient situs/unit match fields. Persist parcel ID; discard returned situs after validation. `JURSCODE` may validate against reviewed county mapping only; never replace CORE geography. |
| `ACRES,SQFTSTRC,YEARBLT` | PROP `parcel.area`, `parcel.yearBuilt`. Convert explicit acres × 43,560 to square feet; leave undocumented LANDAREA/LUOM unused. Structure area is **Structure area from SDAT**, not guaranteed finished/living area. Numeric zero distinct from blank; invalid/missing year stays unknown. |
| `NFMTTLVL,NFMLNDVL,NFMIMPVL,LASTASSD` | PROP `parcel.assessment`: **SDAT new appraised full value**, integer dollars → cents, date from LASTASSD (`YYYYMM`, month precision). Land/improvement parts are optional explanatory components, never summed with total. Not a market valuation, current taxable assessment or tax bill. COST may read this dated context only. |
| `CONVEY1,TRADATE,CONSIDR1,DR1LIBER,DR1FOLIO`; `LU,STRUBLDG` and structure fields above | Latest recorded transfer: date (`YYYYMMDD`), consideration dollars → cents and deed locator. OFFER owns validity/type maps, code **1 only** for a single-property sale, and its production clearance. Code 3/multiple accounts cannot become a home sale price. PROP shows the cleared factual transfer with source/date; no independent comps/valuation route around OFFER's recorded_sales gate. A single transfer is not complete sale history. |
| `MDPVDATE,SDATDATE` | Preserve separately: point edition and assessment linkage, e.g. observed `2025AUG`/`2026AUG`. Parse fixed English month codes, preserve month precision; they are neither the assessment date nor transfer date. Each record carries its own dates. |

`parcel.tax`: **Not on file · Ask your county assessor or tax collector**; no verified annual amount/year, inferred homestead or assessment × rate. Parcel/assessment work without Regrid; transfer still needs OFFER recorded_sales clearance. Missing keys/rights preserve national facts.

COST receives dated assessment context and CORE county selection, **no SDAT amount as an estimate input**. Transfer facts feed OFFER only after its clearance; attendance feeds neither COST nor fit/sorting.

Never request/store owner names/addresses (`OWNADD*`, OWNCITY, OWNSTATE, OWNERZIP/OWNZIP2), occupancy OOI, HOMQL*, exemption classes, mortgages, grantors, legal descriptions, demographics or unlisted fields. PFUW/PFUS, zoning and Critical Area flags are unused, never PLAN inputs. Enforce PROP positive schemas/privacy guards before storage/DTOs/logs.

Provider cadence: [MDP's August 2025 sales methodology](https://planning.maryland.gov/MSDC/Documents/Sale_Data/SalesMethodology_CY2024.pdf) says upstream SDAT sales files update monthly. Service metadata promises no corresponding monthly publication SLA; its catalog modified **2026-06-24** is not a statewide as-of date. [Parcel Points item terms](https://www.arcgis.com/sharing/rest/content/items/042c633a05df48fa8561f245fccdd750?f=json) permit distribution with unmodified metadata and State acknowledgment for derived data, as-is/no accuracy or maintenance guarantee. Retain that notice/metadata in the reviewed source manifest and credit **State of Maryland · MD iMAP · Maryland Department of Planning · SDAT** with every fact's source link and dates. Unknown value date says **As-of date: Not on file**, even after a successful fetch.

The legacy User's Guide URL returned 404; undocumented codes/units fail closed. [SDAT public search](https://sdat.dat.maryland.gov/RealProperty/Pages/default.aspx) prohibits robotic collection: manual link only. No scraper or automatic Socrata activation.

### Attendance zones and Report Card

Requested [ENOUGH_Act_2026 layer 1](https://mdpgis.mdp.state.md.us/arcgis/rest/services/Society/ENOUGH_Act_2026/MapServer/1) and metadata returned **403 on 2026-11-12**. Current schema/year/update/terms remain unverified; do not enable from its filename or silently substitute historical data.

[Historical layer 1](https://mdpgis.mdp.state.md.us/arcgis/rest/services/Society/ENOUGH_Act/MapServer/1) documents **2024–2025**, all 24 LEAs, **annual** updates, representational/nonlegal polygons. Verified fields: `OBJECTID,SITE_STATUS,JURSCODE,SCHOOL_NAME,SCHOOL_DISTRICT_NAME,SCHOOL_TYPE,SCHOOL_TYPE_DETAIL,SCHOOL_YEAR,COUNTY_FIPS,NCESSCH_ID`. Credits: MSDE/MDP/Governor's Office of Children. Neither this schema/year nor its copyright proves current-layer reuse terms.

Activation requires current provider evidence for anonymous access, exact fields, school-year coverage, update exceptions, reuse/cache terms and attribution; manifest records URLs/date/edition/hash. If unavailable, retain a disabled source/gap, enrichment pending and RLT-74 open for school assignment. No access-control bypass.

Once verified, intersect CORE's current point with **that layer only**, selected fields/returnGeometry=false. Persist school name/level/ID, school year, edition and check date; county only validates. Display elementary/middle/high/combined levels. Same-level alternatives, boundary ambiguity, unknown status/type/year, truncation or no match: **Assigned school: Not on file · Ask the school district to confirm the attendance area for this address and school year**. No nearest/first-match or program-placement inference. Cache **30 days**, invalidate by edition/year, re-check July 1/before school year; prior year stays visibly dated.

Exclude CHILD_CPG_PCT/CHILD_CPG_STATUS, poverty/demographics, NOTES, editors and other unlisted fields at projection. No ratings, scores, rankings, enrollment promise or neighborhood inference.

Keep Census districts separate. Use existing [Maryland Report Card](https://reportcard.msde.maryland.gov/) catalog link, verified 2026-11-12: **Find this school on Maryland Report Card**. NCESSCH_ID is not a verified MSDE deep-link ID; link the index. Do not scrape ratings.

### Bounds and failure behavior

Inherit PROP transport, leases, caching and failure behavior unchanged: **3 s/source, 1 MiB response/source, 32 KiB stored/source, two concurrent, 24 s chain, 30 s lease, 24 h failure/ambiguity cooldown**, existing Retry-After/no inline retries. Shared consumers get no extra budget; cold failure disables that source without blocking others.

Retain PROP fences, late-result discard, disabled-source hiding, finite polling and provenance. Removing MD sources leaves national facts. No paid fallback/raw response/new DB/render fetch/route handler. Installed Next **16.4.6** after/caching/route-handler/maxDuration guides were read after npm ci; PROP's continuation contract applies.

## Drafting, confirmation, readiness and re-checks

Use PA's source/snapshot/draft/independent-check/confirmation workflow, hashes/warnings and dry-run import. No unchecked manual bypass or paid reviewer requirement. No members-only forms/mirrors in ingestion. A4 is public association interpretation, not a new 2025 statute or a form license.

| Vision readiness item / RULES key | Completion evidence and owner of remaining work |
| --- | --- |
| State rules / rules | **RLT-72**: confirmed legal tasks/effective evidence plus full topic/local coverage. Pending until checked/reviewed; optional automatic bounded dates remain RULES work. |
| Local cost table / local_costs | **RLT-73**: 24 rows, current effective evidence and in-use municipal/exemption/zero coverage report. Missing current/Montgomery/local evidence stays open. |
| Assistance / assistance | **RLT-73 + COST RLT-49**: reviewed MMP catalog and real human-review evidence, never individual qualification/funding. |
| Enrichment / enrichment | **RLT-74 + PROP RLT-54/OFFER registrations**: permitted dated parcel/assessment/transfer/attendance. Current attendance access/terms open; national fallback cannot satisfy this item. |
| MLS / mls | **Elsewhere: MLS RLT-19**; licensed Maryland feed, not a prospective Bright plan. |
| Comps / comps | **Elsewhere: OFFER RLT-66**; permitted validated coverage/production clearance. One recorded transfer is insufficient. |
| Licensing / legal | **Elsewhere: LEGAL RLT-18**, including source/advice/capability clearance. Confirmed is not counsel-reviewed. |
| Buyer agreement / buyer_agreement | **RLT-72 + PLAN RLT-47**: A1/A2/A4/A6 confirmed, actual agreement distinguished from notice/MLS policy. |

RULES topics: buyer_agreement/disclosure/periods/taxes/funding use the inventory; sale_prices is cited available context with incomplete coverage; property_regime is explanatory other under [Family Law §8-201](https://mgaleg.maryland.gov/2026RS/Statute_Web/gfl/8-201.pdf). attorney_review/option_due_diligence reuse PA's cited not_applicable **only for automatic shared duration/fee**, not actual negotiated terms (A2/D5). Context with unknown effective dates remains explanatory; unresearched scope stays a gap.

Re-check **on/after every July 1**, when county rates change; June review is insufficient. RULES RLT-39 owns scheduling, diffs, dependent invalidation and visible overdue health. Disabled/billing-blocked jobs never create successful timestamps; use its bounded manual path.

RLT-37/39 watches A/D/T/H PDFs/enactments/current editions, GP/calendar dependencies, DLS/successors, in-use county/municipal collector/ordinance sources (including Montgomery), Commission notice and permitted A4, MMP eligibility/products/limits/directives/directories. Laws **90 days**; costs/notices/MMP **30 days**, plus July 1/announced changes. Register changed URLs through RULES; no arbitrary crawl. Identical observations update source-check time only.

PROP/OFFER own source terms/edition checks: at least July 1/annually and before school-year activation. TTLs do not promise provider updates; changed terms disable reuse. No private query enters RULES/AI snapshots. LAUNCH/TRUST/LEGAL/MLS/BETA still own public readiness/signup.

## Evidence register

Checked **2026-11-12**; links are research locators, not fabricated import snapshots/checks/confirmations. All eleven supplied section PDFs returned 200 and were read with matching article/section. Preserve exact permitted supporting spans and real hashes/page maps in implementation. Other verified provider links appear beside their claims above; blocked/404 sources are explicitly identified.

| Key | Primary source / locator |
| --- | --- |
| A1 | [BOP §17-530](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-530.pdf), (a)–(f). |
| A2 | [BOP §17-528](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-528.pdf), (c)–(e), (n); [§17-534](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-534.pdf), current agreement content. |
| A3 | [BOP §17-502](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-502.pdf), (a)–(c). |
| A4 | [Maryland REALTORS touring commentary](https://www.mdrealtor.org/news/important-update-on-touring-agreements-and-maryland-law), public “In our opinion” explanation; no forms/article-year assumption. |
| A5 | [MREC public representation notice](https://labor.md.gov/forms/mrecrearep.pdf), revised 2025-10-14; link only. |
| A6 | [BOP §17-524](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-524.pdf), (a)–(c). |
| D1 | [RP §10-702](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/10-702.pdf), (b)–(h), (k). |
| D2 | [RP §11-135](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11-135.pdf), (a)/(b), (e)/(f), (i)/(j). |
| D3 | [RP §11B-106](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11B-106.pdf), (a), (b), (g). |
| D4 | [RP §11B-108](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11B-108.pdf), (a)–(f). |
| D5 | [RP §14-117](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/14-117.pdf), (a)–(n); local variations are not blanket clearance. |
| T1 | [TP §13-203](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/13-203.pdf), (a), (b)(1)–(5). |
| T2 | [RP §14-104](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/14-104.pdf), (a)–(c). |
| T3 | [DLS FY2026](https://dls.maryland.gov/pubs/prod/NoPblTabPDF/2026CountyLocalTaxRates.pdf), p.3, both FY columns/footnotes. |
| T4 | [TP §12-103](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/12-103.pdf), (a)/(b). |
| H1 | [TP §9-105](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/9-105.pdf); pair 2026 amendments before an operative filing rule. |
| E1 | [2016 Ch.311, HB1469](https://mgaleg.maryland.gov/2016RS/Chapters_noln/CH_311_hb1469t.pdf), §2. |
| E2 | [2019 Ch.381, HB1228](https://mgaleg.maryland.gov/2019RS/Chapters_noln/CH_381_hb1228t.pdf), §17-528 and commencement. |
| E3 | [2024 Ch.359, SB542](https://mgaleg.maryland.gov/2024RS/chapters_noln/Ch_359_sb0542T.pdf), §17-534(c), §2, effective 2024-10-01. |
| E4 | [2001 Ch.228, printed p.1810](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000798/pdf/am798--1810.pdf) and [§2 on p.1811](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000798/pdf/am798--1811.pdf), visually checked; 2001-10-01. Do not mistake the preceding chapter's commencement for this one. |
| E5 | [2013 Ch.594, SB969](https://mgaleg.maryland.gov/2013RS/Chapters_noln/CH_594_sb0969e.pdf), amended §10-702(e)(2)/effective provisions, 2013-07-01. |
| E6 | [2024 Ch.291, SB46](https://mgaleg.maryland.gov/2024RS/Chapters_noln/CH_291_sb0046e.pdf), current enacted changes and §2, 2024-10-01; distinguish struck/proposed language from the surviving text. |
| E7 | [2019 Ch.5, SB94](https://mgaleg.maryland.gov/2019RS/Chapters_noln/CH_5_sb0094t.pdf), CPI reference amendment, effective 2019-07-01. This dates the current §11B-106 version, not a new five-/three-day window. |
| E8 | [1994 Ch.3 §13, p.306](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000773/pdf/am773--306.pdf) and [§32/approval, p.311](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000773/pdf/am773--311.pdf), visually checked: renumbering effective 1994-02-28; current substance in A6. |
| E9 | [2013 Ch.532, HB1236](https://mgaleg.maryland.gov/2013RS/Chapters_noln/CH_532_hb1236e.pdf), current §13-203 version and commencement, effective 2013-07-01. |

## Verification and PR plan

Implementation suites: `describe("docs/specs/state-md.md", ...)`, failing named behavior test first and no open /review findings. Use synthetic fixtures, fake fetch/clock/checker and PGlite, no Neon/live AI/paid calls. Run relevant merged CI-hardening checks. This docs PR requires source/link/arithmetic/diff review, not product tests or billing changes.

| PR / dependencies | Changes | Failing test first / proof | Schema | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-72 — Rules.** RULES **RLT-36/104/37/38**, **RLT-114 (36c)**; CORE **RLT-34** (after 103), **RLT-35**; PLAN 44/45/110/111/46/47; DEAL 58/59. | MD release/declarations, dated statutory evidence, topic/local coverage, actual checks/confirmation; undated tasks, no form defaults. | **“MD rules remain undated review tasks and cannot import as Confirmed.”** Prove independent check with drafting off; every required rule/date; agency/touring exceptions; escrow acceptance anchor; disclosure lender/occupancy limits; complete condo/HOA receipts/change threshold/settlement bounds; missing facts, pinned warnings and CORE role guards. No statutory calculation from the old MD fixture. | None; pack/source data. | Review source rights/effective evidence and dry-run, then explicitly import/check/confirm. Live checks retain upstream budget/privacy approval; no spending authorized here. |
| **RLT-73 — Costs/MMP.** RLT-72; CORE **34/35**; RULES **36/104/37/38/114**, freshness 39; COST **RLT-48/49**. | 24 dated DLS rows plus current collector/effective evidence, distinct levies/allocations, Montgomery components, municipal gaps and COST catalog. | **“All 24 MD jurisdictions have dated cost rows; missing current or municipal evidence keeps a subtotal.”** Test 24510 vs 24005, expired FY rows, evidenced zero, Varies, $500 rounding, thresholds/Charles date, Montgomery examples, missing net slices, state seller-only/local overridable allocation. **“MMP says may qualify without collecting applicant facts or reducing cash to close.”** Test loan/grant, mortgage/price bases, different first-time definitions, missing limits and COST freshness/link fallbacks. | None; pack/source/catalog data. | Review in-use coverage/effective evidence; import/check/confirm costs, review catalog and attest readiness only with proof. |
| **RLT-74 — Enrichment.** CORE **35**, PROP **RLT-54**, OFFER **RLT-66a** registrations/clearance. Independent of COST UI/live RULES AI. | Extend the single Parcel Points source/loader and optional typed projections; attendance source, terms/provenance and national fallback. | **“MD consumers share one source load and keep record dates without people fields.”** Test calls/leases, leading-zero account/situs/unit match, area label, assessment/linkage dates, conveyance 3 and clearance denial. **“Unavailable or old zones never assert a current assigned school.”** Verified-current fixture yields level names/date/Report Card link. Cover boundary/combined-level ambiguity, unknown year/terms, truncation/429/cold budget, owner/poverty canaries, address/removal races. Fixture UI checks phone/keyboard/axe, provenance, family and national-only mode. | None; existing source JSONB and positive adapter schemas. | Review current provider/attendance activation evidence. If unavailable, retain disabled source and keep assignment/readiness open. Owner alone deploys; no account or paid workaround. |

Fixtures may precede integrations; issue completion waits for named dependencies/actual confirmation. RLT-72/73 consume RLT-39/40 without duplicating freshness/provenance. RLT-74 is independent of pack import but not OFFER sales clearance.

No MD DDL. Shared schema gaps return to RULES/PROP first. Neon production/beta has no migration table: additive tables/nullable columns only, db:generate then reviewed new-statements-only script with owner OK; **never db:migrate/replay/real-DB tests**. Owner alone deploys. This PR changes only this file, stays open for Claude and does not wait for billing-blocked Actions.

## Open questions for the owner

None. Existing RULES checking budget/privacy and LEGAL/OFFER clearance remain upstream. Incremental spend **$0**; no new paid source/account/public promise/form license. Evidence gaps have named owners above.
