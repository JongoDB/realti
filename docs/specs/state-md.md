# Maryland state guide

| | |
| --- | --- |
| **Status** | Proposed; approval precedes implementation. |
| **Spec path** | `docs/specs/state-md.md` |
| **Tracking** | [RLT-16](https://linear.app/jongodb/issue/RLT-16), P3 MD. Outcomes: RLT-72, RLT-73 and RLT-74. |
| **Depends on** | [Vision](product-vision.md), especially State guides, Property facts, Cash to close and Principles 7, 8, 10–12; [CORE](deal-model.md), [RULES](state-rules.md), [PA](state-pa.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PROP](property-facts.md), [DEAL](deal-timeline.md), [DOCS](documents.md), [ROOM](deal-room.md), [OFFER](offer-options.md) and [CI](ci-hardening.md). |
| **Scope** | Maryland pack and catalog data, county costs, and optional property adapters. Their shared engines remain authoritative. |

## Problem

Maryland needs cited representation, review-window and closing-cost data in PA’s engine. Assessments cannot establish eligibility or future taxes; school polygons cannot promise enrollment. Missing local evidence stays visible.

## Existing interfaces and decisions

At reviewed main **e5fbe9c**, CORE RLT-34 commands and RULES RLT-37 ingestion are merged. Reuse those modules and PROP. Its PA-only source schema needs the additive MD contracts below.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Reuse PA and ship undated tasks without an MD calendar. | RULES owns counting and bounded rights. |
| Use disjoint bases and one composed exemption. | A second applicable exemption conflicts. |
| Bound FY2026 rates by their evidence period. | Retrieval cannot prove current rates. |
| Share Parcel Points; parcel TTL seven days. | Avoid duplicate or daily assessment fetches. |
| Gate sales output, not subject matching. | OFFER off must preserve ordinary facts. |
| Verify repeated access to the 2026 school layer. | One response is not reliable access. |
| Generalize agency copy and targeted limits in COST. | PHFA-only shapes cannot represent MMP. |

## Pack contract and observable behavior

Use `data/state-packs/MD/<release>.json`, schemaVersion 1, release 1, fixtureOnly false, rule versions 1. Inherit RULES and PA’s lifecycle, notices, authorization and warnings. Readiness starts pending; import never confers Confirmed. RLT-72 needs a passing independent check and owner confirmation even with drafting off.

### Statewide rule inventory (RLT-72)

Verified **2026-11-12**. Prefix IDs with MD. Default: state MD, law, task, effectiveAt as_of; conjoin indicated stage. Role means askRole and initial Step role, never an assigned person. PLAN owns pre-offer Steps, DEAL contract Steps and NOTIFY mail. All tasks are undated. Dates below identify the cited provision’s current version.

Default task metadata below is periods, under_contract, attorney; overrides follow the ID. Stage matches phase unless stated.

| ID and overrides | Applies when | Statement and timing; source quote | Effective date |
| --- | --- | --- | --- |
| `agency.disclosure`: buyer_agreement, pre_offer, agent | licenseeInvolved=true | Review the public representation notice by first scheduled face-to-face. Initial remote seller-agent contact also discloses; written-agreement and open-house exceptions apply. “not later than the first scheduled face–to–face contact” [A1,A5]. | **2016-10-01** [E1] |
| `agency.buyer-agreement`: buyer_agreement, pre_offer, agent | agentRelationship considering, represented or showing_only | Review written services, pay, term and cancellation before representation. Nonagency touring-only agreements do not suffice; seller-agent assistance differs. “a written agreement between a broker and a client” [A2,A4]. | **2019-10-01** definitions [E2]; **2024-10-01** content [E3], combined rule date |
| `escrow.verify`: agent | brokerHoldsDeposit=true | Confirm prompt trust deposit within **7 business days after both parties accept**. Anchor contractAccepted; authorized written directions can differ. “7 business days after the acceptance of a contract of sale by both parties” [A3]. | **2001-10-01** [E4] |
| `disclosure.review`: disclosure, pre_offer, agent | disclosureStatuteApplies=true | Review disclosure or disclaimer, including known latent defects. ≤4 single-family units; confirm (b)(2) exceptions and land-installment timing. “on or before entering into a contract of sale” [D1]. | **2013-07-01**, current section [E5] |
| `disclosure.late-review` | disclosureStatuteApplies=true; windowStillRelevant=true; `after(events.disclosureReceived, events.contractEffective)` | Verify rescission before receipt or **5 days following receipt**, subject to (h)(2) lender notices and earlier closing or occupancy. Anchor disclosureReceived. “within 5 days following receipt of the disclosure or disclaimer statement” [D1]. | **2013-07-01** [E5] |
| `condo.resale-review` | home.condo=true; condoResaleApplies=true; windowStillRelevant=true | Verify **7 days after complete receipt**, ending at closing; anchor condoPackageReceived. Package differs below seven units. Exclude developer initial, nonresidential and foreclosure cases; 15-day seller delivery is separate. “within 7 days following receipt of all of the information” [D2]. | **2024-10-01**, asbestos change [E6] |
| `hoa.initial-review` | home.hoa=true; hoaDisclosureApplies=true; hoaInitialWindowApplies=true; windowStillRelevant=true | Verify **5 calendar days after all information** unless received ≥5 calendar days before contract. Anchor hoaPackageReceived. Resales or initial sales in ≤12-lot developments, residential use; delivery within 20 calendar days after contract. “after receiving all of the MHAA information” [D3,D4]. | **2019-07-01**, current §11B-106 [E7] |
| `hoa.change-review` | home.hoa=true; hoaDisclosureApplies=true; hoaAdverseChangeApplies=true; windowStillRelevant=true | Verify **3 calendar days after notice**, anchor hoaChangeReceived. Mandatory-charge change >10% or substantial material adverse amendment; settlement ends right. “3 calendar days to cancel this contract” [D3,D4]. | **2019-07-01** [E7]; pin D4 |
| `title.choice`: buyer_agreement, pre_offer, title | singleFamilyContractByLicensee=true | Confirm buyer choice of title insurer, settlement company, escrow provider, lender and title lawyer. Bold notice required; omission alone does not invalidate. “the buyer has the right to select” [A6]. | **1994-02-28**, numbering [E8] |
| `tax.first-time-review`: taxes, closing, title | stage under_contract or closing | Confirm Maryland status, occupancy and sworn statements before COST treatment. “the transfer tax shall be paid entirely by the seller” [T1]. | **2013-07-01** [E9] |

Late-receipt after gate: timely or equal receipt is false; missing receipt is **unknown**, producing the Ask-attorney gap that explains pre-receipt rights. `disclosure.scope`, disclosure, pre_offer and attorney, covers disclosureStatuteApplies=false [D1]. D4 also governs missing HOA information, foreclosures and qualified refunds; no automatic exercise of rights.

Reuse PA’s gated `contract.inspection`, inspection-response, mortgage-commitment, appraisal, deposit-delivery and title-order rows with their roles and **C1/C2** evidence. Keep PA’s supporting task metadata: `contract.review` confirms signed terms; `settlement.prepare` distinguishes settlement, funding, recording and keys [C2]. DOCS owns private copies, never members-only form text or defaults. `homestead.ask`: taxes, post_close, title, primaryResidence=true; confirm application and tax year with [SDAT](https://dat.maryland.gov/realproperty/Pages/Maryland-Homestead-Tax-Credit.aspx) and H1. No computed filing date or tax.

### Declarations and RULES open items

Reuse PA’s stage, licenseeInvolved, brokerHoldsDeposit and national facts. Grouped keys share the first namespace. PLAN writes them; title confirmation binds property, county, rule version and effective basis.

| Keys | Type and role |
| --- | --- |
| `terms.agentRelationship`; `contractEdition` | Enum none, considering, represented, showing_only; text ≤80. Agent. Drop contractFormCode. |
| `terms.inspectionEnabled`, `inspectionResponseEnabled`, `appraisalEnabled`, `mortgageCommitmentEnabled`, `depositDeliveryRequired`, `titleOrderRequired` | Booleans; inherited PA roles and meanings. |
| `terms.disclosureStatuteApplies`, `windowStillRelevant`, `condoResaleApplies`, `hoaDisclosureApplies`, `hoaInitialWindowApplies`, `hoaAdverseChangeApplies` | Booleans, attorney; confirm scope and receipt, not private narratives. |
| `terms.singleFamilyContractByLicensee`, `initialSale`, `deferredWaterSewerApplies`, `localNoticeApplies`, `improvedResidential`, `taxSale` | Booleans, title; no enrichment inference. |
| `terms.stateTransferBuyerBps`, `countyTransferBuyerBps`, `recordationBuyerBps` | Integers 0–10000, title. Montgomery slices share the recordation allocation. |
| `taxAttestations.mdFirstTimeBuyer` | Enum eligible, ineligible, unknown; title, full TP criteria. |
| `terms.recordationPrincipalResidence<FIPS>` for **24001, 24005, 24011, 24019, 24023, 24031, 24037, 24041, 24043, 24047, 24510** | Eleven separate enum declarations, eligible, ineligible, unknown; title. Confirm cited county criteria and affidavits. Eligible selects reduced base; ineligible ordinary; unknown gap. Never default from primaryResidence. |
| `money.consideration`, `countyTransferTaxable`, `recordationTaxable` | Integer cents 0–9007199254740991, title; independently confirmed. |
| `events.contractEffective`, `contractAccepted`, `disclosureReceived`, `condoPackageReceived`, `hoaPackageReceived`, `hoaChangeReceived`, `closingPlanned`, `closing`, `occupancy` | RULES event shape; countsFromKey is corresponding snake_case literal. Agent except association receipts (attorney) and actual closing or occupancy (title). |

`countyTimeZones`: all 24 FIPS use America/New_York [49 CFR §71.4](https://www.ecfr.gov/current/title-49/subtitle-A/part-71/section-71.4). **No MD calendar in release 1.** A future calendar is RULES pack data under [GP §1-111](https://mgaleg.maryland.gov/2026RS/Statute_Web/ggp/1-111.pdf); DEAL only consumes it.

**Open for RULES — counting and bounded rights.** [DEAL’s conflict](deal-timeline.md#day-counting-and-public-evidence) remains: [GP §1-302](https://mgaleg.maryland.gov/2026RS/Statute_Web/ggp/1-302.pdf) excludes anchor and intermediate Sundays and holidays for periods ≤7 days; HOA expressly says calendar days. Schema 1 cannot bound receipt-plus-period by closing, occupancy or lender termination, or compare HOA prior receipt. Keep tasks and reviewed scope facts. RULES owns any calculation and broker calendar; its old five-calendar-day fixture is not law.

**2025–2026:** [MGA 2025](https://mgaleg.maryland.gov/mgawebsite/Laws/StatutesAffected?archived=True&statuteValue=grp&ys=2025RS) and [2026](https://mgaleg.maryland.gov/mgawebsite/Laws/StatutesAffected?archived=True&statuteValue=grp&ys=2026RS), including BOP and TP indexes, establish no enacted change to the required agency, escrow, rescission or state-transfer provisions. Check chapters, not introduced bills. RP §14-117 added the wholesaling reference in 2025 Chs.508/509; TP §9-105 has 2026 Chs.718/719. MREC notice revision: **2025-10-14**. Unknown effective dates allow explanatory context only.

## Local coverage and costs (RLT-73)

RLT-35’s current Census DTO supplies jurisdictions, never postal city or SDAT. City **24510** differs from County **24005**. Reuse PA’s saved-home and active-Deal coverage report; unresolved or unmeasured coverage stays a gap.

Use RULES 36c disclosure coverage at countyFips and placeGeoid, with its not_in_place handling. D5 covers water and sewer, recorded covenants, critical-area and military notices with local exceptions. Include applicable Prince George’s private-assessment and impact-fee, Charles and St. Mary’s agricultural, and Anne Arundel enforcement notices. Local ordinances still need evidence; PROP establishes none of these duties.

Missing scope shows **Local rule not on file: ask your title company** and COST’s **Known costs subtotal**. Inherit RULES tax scopes and evidenced-zero requirements.

### DLS FY2026 inventory

**Each row:** T3 p.3, FY2026; verified **2026-11-12**; source period **2025-07-01–2026-06-30**. FY2026-only versions end effectiveTo 2026-07-01. RLT-73 establishes current collector and commencement evidence before later use. Recordation is per $500 **or fraction** [T4]; county transfer adds to state.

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

Charles rose $5 → $7 between FY columns. DLS footnotes cover only Montgomery and Anne Arundel; **no municipal add-on is listed**, not proof of zero. Exclude unrelated tax columns.

### Tax envelopes, allocation and county relief

Tax envelopes: topic taxes, phase closing, askRole title; effectiveAt and effectiveDateEvent both select events.closingPlanned. IDs: `MD.tax.transfer.state`, `MD.tax.transfer.<FIPS>`, `MD.tax.recordation.<FIPS>[.<slice>][.<variant>]`. Component IDs: MD.state.transfer and MD.county.<FIPS>.transfer or recordation[.<slice>]; disjoint variants share the component. Groups MD.transfer and MD.recordation add parts, never totals again.

| Data | Representation |
| --- | --- |
| State | money.consideration, rate 1/200, half_up [T1,E9]. |
| County transfer | money.countyTransferTaxable, sourced rational rate or fixed zero. |
| Recordation | money.recordationTaxable, perUnit unitCents 50000, chargeCents table dollars ×100, roundUnits up [T4]. Title confirms instrument and base. |
| Ordinary deed liability | Equal, overridable by agreement [T2]. CustomarySplit null unless sourced; mortgage instruments excluded. |
| First-time state | exemptionId mdFirstTimeBuyer; reduceRate 1/400, seller-only liabilityOverride, non-overridable [T1]. Professional eligible attestation, improvedResidential and primaryResidence required. |
| First-time local | Same mdFirstTimeBuyer ID and attestation; applicable T2 scope and taxSale=false. Without local rate relief, creditCents 0 with seller-only, overridable liabilityOverride. Label allocation, not exemption. |

TP attestation: no prior Maryland principal residence, intended principal occupancy, every grantee qualifying or a permitted nonoccupying purchase-money co-maker or guarantor, and required sworn statements; agent statements need diligent inquiry. National and MMP first-time answers do not qualify. Inherit RULES’ unknown-eligibility and conflicting-allocation gaps.

**County relief:** TP §12-103(b)(2)–(3) permits relief omitted by DLS. Represent principal-residence “first $X” as a **disjoint basis.subtractCents variant**, selected by the county’s title-confirmed fact. It consumes no exemption slot. A local first-time rate reduction with mdFirstTimeBuyer’s **same full criteria** combines reduceRate and seller-only, overridable liabilityOverride in that **one exemption**; never add reduction and allocation exemptions.

RLT-73 verifies primary sources, conditions and dates for every declared principal-residence county and first-time relief in Cecil, Queen Anne’s, Washington and Caroline. These review leads are not operative evidence. [Cecil Finance](https://www.cecilcountymd.gov/368/Recordation-Transfer) says first-time purchases are exempt; its [older example p.3](https://www.cecilcountymd.gov/DocumentCenter/View/783/Recordation-Tax---Other-Examples-and-Information-PDF?bidId=) uses 0.25%. Retain the conflict and ask title.

**Open for RULES — local relief composition:** Washington uses county-specific first-time criteria; Caroline may stack relief. Neither fits a second applicable exemption. Baltimore City’s ordinary principal-residence benefit also belongs wholly to one payer, not half of reduced tax. RULES owns generic composition and allocation support; affected outcomes stay gaps, with no MD calculator.

**Anne Arundel:** [Res.17-23](https://www.aacounty.org/sites/default/files/2023-07/res-17-231.pdf), operative **2023-07-01**: whole consideration at least $1 million pays 1.5%. Use whole_base brackets, 1/100 below 100000000 cents and 3/200 thereafter. No band fact; nonstandard bases ask title.

**Montgomery:** [July 2025 Council packet pp.6–7](https://montgomerycountymd.granicus.com/MetaViewer.php?event_id=16548&meta_id=199523&view_id=169) quotes §52-16B(a)–(b); [Code note](https://codelibrary.amlegal.com/codes/montgomerycounty/latest/montgomeryco_md/0-0-0-150655) dates tiers **2023-10-01**. Use the packet if amlegal blocks access. [Finance examples](https://assets.montgomerycountymd.gov/files/Recordation_Tax_New_Tier_Examples_0.pdf) confirm five additive perUnit slices on one gross base:

| Slice | Ordinary subtractCents | capCents | Charge cents per $500 |
| --- | ---: | ---: | ---: |
| First $500,000 | 0 | 50000000 | 445 |
| $500,000–$600,000 | 50000000 | 10000000 | 675 |
| $600,000–$750,000 | 60000000 | 15000000 | 1020 |
| $750,000–$1,000,000 | 75000000 | 25000000 | 1078 |
| Above $1,000,000 | 100000000 | omitted | 1135 |

Principal-residence slice 1 instead subtracts **10000000** cents and caps at **40000000**; slices 2–5 stay unchanged. Title confirms individual occupancy for seven of the next twelve months. No net bases or extra exemption. Test examples **1,3,5,7,9**: $400k → **$2,670**, $575k → **$4,572.50**, $675k → **$6,440**, $775k → **$8,509**, $1.075m → **$15,062.50**, plus boundaries and fractional units.

Packet p.7 gives residential whole-base transfer: **0.25% below $40,000, 0.5% below $70,000, 1% thereafter**. Confirm gross basis, classification and enactment dates. Nonresidential and agricultural cases stay gaps.

**Fixtures:** $400k state transfer: ordinary **$2,000**; eligible **$1,000, buyer $0, seller $1,000**. Baltimore City base: state $2,000 + city $6,000 + recordation $4,000 = **$12,000**. First-time treatment alone gives buyer $0 and seller **$11,000 before local relief**. Confirmed $22,000 principal-residence relief under [City §16-2](https://codes.baltimorecity.gov/us/md/cities/baltimore/code/28/16-2) lowers recordation to **$3,780** and seller total to **$10,780**; missing confirmation leaves a gap. [§16-1](https://codes.baltimorecity.gov/us/md/cities/baltimore/code/28/16-1) and [§17-2](https://codes.baltimorecity.gov/us/md/cities/baltimore/code/28/17-2) support base rates. Current-date proof still gates live use.

`data/cost-payers/MD.json` stays absent: customary payers show **Not on file**. A follow-up like PA’s RLT-115 supplies evidence. Assessment supplies no closing-tax base or future bill.

## Maryland Mortgage Program (RLT-73)

Use COST’s catalog shapes and privacy rules in `data/assistance-programs/MD.json`. Checked **2026-11-12**; effectiveFrom null absent commencement evidence. Fixed template: **You may qualify — check with MMP or a participating lender. Realti has not checked eligibility.** Keep **Published criteria, not an eligibility check**. No applicant matching or COST deduction.

[Eligibility](https://mmp.maryland.gov/learn-about-buying-home/loan-eligibility) includes principal occupancy, income and purchase limits, education and lender approval. MMP’s usual three-year first-time lookback differs from tax law; exceptions need lender review. Fixed order:

| Record and official source | Headline reference |
| --- | --- |
| [1st Time Advantage](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage), mortgage | For first-time buyers and exceptions. Direct has no assistance; 6000 offers a deferred 0% $6,000 second mortgage. Other products offer 3%, 4% or 5% of the first mortgage. HomeStart offers 6% at ≤50% AMI. |
| [Flex](https://mmp.maryland.gov/home-loans/mmp-flex-loans), mortgage | For first-time or repeat buyers. Direct has no assistance; 6000 and 3% offer deferred 0% second mortgages. No other real property at closing; lender conditions apply. |
| [Partner Match](https://mmp.maryland.gov/home-loans/down-payment-assistance), assistance | Eligible partner assistance with Advantage 6000 or Flex 6000: up to $2,500 match. No automatic stacking. |
| [SmartBuy](https://mmp.maryland.gov/home-loans/maryland-smartbuy-loan), assistance | Published: debt ≥$1,000, score ≥720, full payoff for one borrower, up to 15% of price capped at $25,000; loan and forgiveness terms apply. Collect no applicant data. |
| [HomeAbility](https://mmp.maryland.gov/home-loans/homeability-loan), mortgage | Disability, caregiver and income criteria; link terms, collect none. |
| Specialty directory records | [FHA 203K Limited](https://mmp.maryland.gov/home-loans/fha-203k-limited-loan), eligible rehabilitation; [UPLIFT](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage/mmp-uplift), eligible properties; [First Homes for First Responders and Teachers](https://mmp.maryland.gov/home-loans/mmp-1st-time-advantage/first-homes-first-responders-and-teachers); [Montgomery specialties](https://mmp.maryland.gov/home-loans/montgomery-county-specialty-products); [Prince George's Pathway to Purchase](https://mmp.maryland.gov/home-loans/pathway-purchase-prince-georges-county). Separate records; county scope only where sourced. |

Link [official lenders](https://mmp.maryland.gov/lenders-and-partner-listings/search-lender-directory) and [limits](https://mmp.maryland.gov/resources-lenders). Inherit COST’s applicant-data and referral prohibitions.

**Open for COST — agency copy:** RLT-49 must take the agency name from catalog data in PHFA’s fixed fallback and suppression strings. MD supplies MMP; no MD rendering branch. Inherit COST’s suppression and monthly-check rules, with July human review.

**Open for COST — targeted limits:** one county row cannot express MMP’s targeted and non-targeted limits. Ship empty countyLimits with the existing fallback after agency substitution. [Directive 2026-04](https://mmp.maryland.gov/resources-lenders/directives-notifications/directive-2026-04-2026-mmp-income-and-purchase-price-limits) dates the chart to reservations from **2026-06-24**. COST owns a generic extension; never collapse areas or copy PHFA bands.

## Enrichment adapters (RLT-74)

### Additive PROP contracts

Add the source IDs and fact keys below to PROP’s model.ts, registration schemas and DTO projection. Generalize the PA-only registration validation with CORE coverage data. No MD rendering branch, DDL or duplicate client.

| Source ID and registration file | factKeys and scheduling |
| --- | --- |
| `md.parcel-points`, OFFER's existing Parcel Points entry in `data/property-facts/sales/sources.json` | `parcel.id`, `parcel.area`, `parcel.yearBuilt`, `parcel.assessment`, new `parcel.assessmentComponents`, new `parcel.lastTransfer`, and OFFER's `sales.comparables`. Extend the one source identity, row, loader and lease. |
| `md.sdat-socrata`, OFFER's existing disabled candidate in that same file | `sales.comparables`. Keep its activation gate; no second SDAT path or activation here. |
| `md.attendance-zones`, `data/property-facts/registrations/MD.json` | New `school.assigned` only. Use PROP's optional coverage registration, state MD; successful refresh **30 days**. |

These IDs name RLT-66a’s corresponding registrations, not aliases. Match subjects and load parcel facts **with OFFER off**. Only lastTransfer and sales.comparables require its recorded_sales gate, including cached DTOs.

Parcel and assessment TTL: **seven days**; enabled sales: **24 hours**. One source runs at the earliest due consumer, sharing its lease and budget; sales may incidentally refresh parcel facts. Use fact provenance timestamps. Gating cached sales never disables parcel output.

Keep parcel.assessment’s value **{valueCents,type}** unchanged. New keys use PROP’s nullable fact and provenance wrapper:

| New key | Strict value shape |
| --- | --- |
| `parcel.assessmentComponents` | `{landValueCents:number\|null,improvementValueCents:number\|null}`. Nonnegative safe integer cents. Both missing means a missing fact; never add parts to the displayed total. |
| `parcel.lastTransfer` | `{transferDate:ISODate,considerationCents:number,deedBook:string\|null,deedPage:string\|null}`. Valid date no later than retrieval, positive safe integer cents; deed strings at most 80 characters. OFFER's conveyance and clearance rules apply. |
| `school.assigned` | `{schoolYearStart:number,schoolYearEnd:number,schools:[{schoolId:string,name:string,districtName:string,type:enum}]}`. Consecutive years from 2000–2100; 1–8 schools. Type enum elementary, middle, high, combined. Nonempty strings bounded at 80, 120 and 120 characters respectively. No unknown provider fields. |

### Parcel Points fields and provenance

Verified **2026-11-12**: [MD Property Data](https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer), **layer 0 Parcel Points**. Layer 1 is raster Tax Maps, layer 2 Tax Map Grids; neither is parcels. Reuse OFFER’s canonical mdgeodata host, not another alias registration.

Reuse OFFER’s exact situs and unit matching, leading-zero IDs and bounded selected-field queries. No owner, nearest-point or second-geocoder fallback.

| Fields | Use |
| --- | --- |
| ACCTID; ADDRESS, STRTNUM, STRTDIR, STRTNAM, STRTTYP, STRTSFX, STRTUNT, CITY, ZIPCODE | Parcel ID and transient match; discard situs afterward. JURSCODE validates only, never replaces CORE geography. |
| ACRES, SQFTSTRC, YEARBLT | Area: acres ×43,560. Label SQFTSTRC **Structure area from SDAT**, not living area. YEARBLT must be a four-digit string within PROP bounds, never a parsed prefix or zero. LANDAREA and LUOM stay unused. |
| NFMTTLVL, NFMLNDVL, NFMIMPVL, LASTASSD | Full appraisal and separate components, dollars to cents. LASTASSD is YYYYMM. Not taxable assessment or a bill. |
| CONVEY1, TRADATE, CONSIDR1, DR1LIBER, DR1FOLIO; LU, STRUBLDG | OFFER classification; conveyance 1 only, never multiple-account code 3. TRADATE: strict YYYYMMDD, reject **dates after retrieval**, including 20261202 fetched on 2026-11-12. Latest transfer only. |
| MDPVDATE, SDATDATE | Separate point edition and assessment linkage. Parse English month codes such as 2025AUG with month precision; never replace value dates. |
| SDATWEBADR | Unused. Keep PROP’s manual index link rather than add another URL-bearing fact shape. |

Exclude owner names, mailing addresses, OOI, HOMQL, exemptions, grantors, mortgages, legal narratives, demographics and unlisted fields. Zoning, Critical Area, PFUW and PFUS remain unused. parcel.tax: **Not on file · Ask your county assessor or tax collector**. COST receives assessment context and CORE county only; no SDAT amount enters its estimate. Schools feed no COST, fit or sorting.

[MDP methodology](https://planning.maryland.gov/MSDC/Documents/Sale_Data/SalesMethodology_CY2024.pdf), August 2025: monthly upstream SDAT files, no service SLA. Catalog date 2026-06-24 is not record as-of. [Terms](https://www.arcgis.com/sharing/rest/content/items/042c633a05df48fa8561f245fccdd750?f=json): unchanged metadata, State acknowledgment for derived data, as-is. Credit **State of Maryland · MD iMAP · MDP · SDAT**; show each record date or Not on file. [SDAT search](https://sdat.dat.maryland.gov/RealProperty/Pages/default.aspx) is manual only; robotic collection is prohibited.

### School Attendance Zones 2026

Use [ENOUGH_Act_2026 layer 1](https://mdpgis.mdp.state.md.us/arcgis/rest/services/Society/ENOUGH_Act_2026/MapServer/1), **School Attendance Zones 2026**. Anonymous metadata: **200, 2026-11-12**. School year **2026–27**, all 24 systems, annual updates, **“for representational purposes only”**, not official enrollment information. Credit **MSDE · MDP · Governor’s Office of Children**; retain provider terms, not an inferred copyright license.

**LEA_SITE → schoolId**. Manifest mapping: **FY2027 → 2026–27**; unmapped tokens stay unknown. SITE_STATUS, SCHOOL_TYPE_DETAIL and NCESSCH_ID do not exist here.

Intersect CORE’s point; returnGeometry=false. Select OBJECTID, LEA_SITE, JURSCODE, SCHOOL_NAME, SCHOOL_DISTRICT_NAME, SCHOOL_TYPE, SCHOOL_YEAR, COUNTY_FIPS. Exclude CHILD_CPG_PCT, CHILD_CPG_STATUS, NOTES, SCHOOL_STREET_ADDRESS, editors and geometry. Only **Elementary, Middle, High, Combined** qualify; not Charter, Program, Vocational/Technical, Alternative or Special Education. Combined gets no inferred grades. Deduplicate by LEA_SITE and type; retain year and provenance.

Ambiguous boundaries or same-type alternatives, unknown type or year, truncation or no qualifying match: **Assigned school: Not on file · Ask the school district to confirm the attendance area for this address and school year**. Successful rows retain the representational caveat. Refresh **30 days**; invalidate by edition or year, check July 1 and before school year. No ratings, nearest-school or enrollment promise.

Before activation, record repeated successful anonymous metadata and bounded-query responses, with dates, statuses and no token, as OFFER does for Socrata. Verify current schema, year, reuse terms and attribution. Until then keep the source disabled and readiness pending; landing it disabled does not complete RLT-74.

MD report-card catalog data supplies **Find this school on Maryland Report Card** and [official URL](https://reportcard.msde.maryland.gov/). No verified LEA_SITE deep link or ratings import.

### Bounds

Inherit PROP: 3 seconds and 1 MiB per source, 32 KiB stored facts, two concurrent requests, 24-second chain, 30-second lease, 24-hour failure cooldown and Retry-After. One shared budget; retain fences, disabled-cache hiding, polling, authorization and national fallback. No raw payloads or paid fallback.

## Confirmation, readiness and re-checks

| Vision readiness item and RULES key | Completion evidence |
| --- | --- |
| State rules, rules | RLT-72 confirms required rules, dates, topics and scoped coverage. Counting automation remains RULES work. |
| Local costs, local_costs | RLT-73 supplies 24 current rows and in-use municipal, exemption and zero evidence. Unresolved local composition or coverage stays open. |
| Assistance, assistance | RLT-73 and COST RLT-49 publish reviewed MMP data and actual human-review evidence. |
| Enrichment, enrichment | RLT-74 and PROP RLT-54 prove optional parcel and school facts. Sales retain OFFER clearance; attendance retains repeated-access and terms gates. |
| MLS, mls | Owned elsewhere: MLS RLT-19 obtains licensed Maryland coverage. |
| Comps, comps | Owned elsewhere: OFFER RLT-66 validates permitted coverage and production clearance. |
| Licensing notes, legal | Owned elsewhere: LEGAL RLT-18. Confirmed is not counsel-reviewed. |
| Buyer agreement, buyer_agreement | RLT-72, with PLAN RLT-47 display, confirms notice, agreement and exceptions separately. |

Topic context follows PA: sale_prices available with limits; property_regime explanatory other under [Family Law §8-201](https://mgaleg.maryland.gov/2026RS/Statute_Web/gfl/8-201.pdf). attorney_review and option_due_diligence are not_applicable only for automatic shared duration or fee, not contract terms [C1,C2]. Other topics use the inventory; unknown scopes stay gaps.

Re-check **on or after every July 1**. RLT-37 and RLT-39 watch statute PDFs, chapters and successor editions; GP dependencies; DLS successors; in-use local sources; MREC and permitted A4; MMP products, criteria, limits and directives. Laws **90 days**; costs, notices and MMP **30 days**, plus July and announced changes. Blocked jobs stay overdue; unchanged observations do not approve content. PROP and OFFER check terms and editions annually and before school-year activation.

## Evidence register

Verified **2026-11-12**. All eleven requested statute PDFs returned 200. Implementation retains permitted spans, hashes and page maps; research is not an import snapshot or confirmation.

| Key | Primary source / locator |
| --- | --- |
| A1 | [BOP §17-530](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-530.pdf), (a)–(f). |
| A2 | [BOP §17-528](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-528.pdf), (c)–(e), (n); [§17-534](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-534.pdf). |
| A3 | [BOP §17-502](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-502.pdf), (a)–(c). |
| A4 | [Maryland REALTORS touring commentary](https://www.mdrealtor.org/news/important-update-on-touring-agreements-and-maryland-law); public commentary only. |
| A5 | [MREC public representation notice](https://labor.md.gov/forms/mrecrearep.pdf), revised 2025-10-14; link only. |
| A6 | [BOP §17-524](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-524.pdf), (a)–(c). |
| C1 | [CFPB inspection guidance](https://www.consumerfinance.gov/owning-a-home/close/schedule-a-home-inspection/), contingencies and appraisal distinction. |
| C2 | [CFPB closing providers](https://www.consumerfinance.gov/owning-a-home/close/shop-for-title-insurance-and-other-closing-services/) and [lender requests](https://www.consumerfinance.gov/owning-a-home/close/submit-documents-and-answer-requests-from-the-lender/). |
| D1 | [RP §10-702](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/10-702.pdf), (b)–(h), (k). |
| D2 | [RP §11-135](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11-135.pdf), (a)/(b), (e)/(f), (i)/(j). |
| D3 | [RP §11B-106](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11B-106.pdf), (a), (b), (g). |
| D4 | [RP §11B-108](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/11B-108.pdf), (a)–(f). |
| D5 | [RP §14-117](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/14-117.pdf); local exceptions apply. |
| T1 | [TP §13-203](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/13-203.pdf), (a), (b)(1)–(5). |
| T2 | [RP §14-104](https://mgaleg.maryland.gov/2026RS/Statute_Web/grp/14-104.pdf), (a)–(c). |
| T3 | [DLS FY2026](https://dls.maryland.gov/pubs/prod/NoPblTabPDF/2026CountyLocalTaxRates.pdf), p.3, both FY columns/footnotes. |
| T4 | [TP §12-103](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/12-103.pdf), (a)/(b). |
| H1 | [TP §9-105](https://mgaleg.maryland.gov/2026RS/Statute_Web/gtp/9-105.pdf); read with 2026 amendments. |
| E1 | [2016 Ch.311, HB1469](https://mgaleg.maryland.gov/2016RS/Chapters_noln/CH_311_hb1469t.pdf), §2. |
| E2 | [2019 Ch.381, HB1228](https://mgaleg.maryland.gov/2019RS/Chapters_noln/CH_381_hb1228t.pdf), §17-528 and commencement. |
| E3 | [2024 Ch.359, SB542](https://mgaleg.maryland.gov/2024RS/chapters_noln/Ch_359_sb0542T.pdf); 2024-10-01. |
| E4 | [2001 Ch.228, printed p.1810](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000798/pdf/am798--1810.pdf) and [§2 on p.1811](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000798/pdf/am798--1811.pdf); 2001-10-01. |
| E5 | [2013 Ch.594, SB969](https://mgaleg.maryland.gov/2013RS/Chapters_noln/CH_594_sb0969e.pdf), amended §10-702(e)(2)/effective provisions, 2013-07-01. |
| E6 | [2024 Ch.291, SB46](https://mgaleg.maryland.gov/2024RS/Chapters_noln/CH_291_sb0046e.pdf); 2024-10-01. |
| E7 | [2019 Ch.5, SB94](https://mgaleg.maryland.gov/2019RS/Chapters_noln/CH_5_sb0094t.pdf); CPI amendment, 2019-07-01. |
| E8 | [1994 Ch.3 §13, p.306](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000773/pdf/am773--306.pdf) and [§32/approval, p.311](https://msa.maryland.gov/megafile/msa/speccol/sc2900/sc2908/000001/000773/pdf/am773--311.pdf); renumbering, 1994-02-28. |
| E9 | [2013 Ch.532, HB1236](https://mgaleg.maryland.gov/2013RS/Chapters_noln/CH_532_hb1236e.pdf); 2013-07-01. |

## Verification and PR plan

Suites use `describe("docs/specs/state-md.md", ...)`, synthetic fixtures and fake fetch, clock and checker; PGlite where needed. Begin with the named failing test, run relevant CI-hardening checks and leave no /review findings. No Neon or live AI.

| PR and dependencies | Change and failing test first | Schema | Owner action |
| --- | --- | --- | --- |
| **RLT-72.** RULES RLT-36, RLT-104, RLT-37, RLT-38, RLT-114 (36c); CORE RLT-34 and RLT-35. **Display only:** PLAN 44–47, 110, 111; DEAL 58, 59. Pack data needs no DEAL. | MD pack. **“MD cannot import as Confirmed; missing receipt is unknown.”** Test evidence, effective dates, after gate, exceptions, complete receipts and undated tasks; inherit PA lifecycle proof. | None. | Review rights and dry-run; import, check and confirm. Upstream checking budget and privacy gate remains. |
| **RLT-73.** RLT-72; same CORE and RULES dependencies; RULES RLT-39; COST RLT-48 and RLT-49. | Cost variants and catalog. **“24 dated counties compose one exemption and retain gaps.”** Test expired rates, exact scopes, AA bands, Montgomery and City examples, conflicts and stacking. **“MMP uses catalog agency copy, without applicant matching.”** Cover both COST open items and inherited freshness. | None. | Confirm current local evidence, imports and catalog; attest readiness only with proof. |
| **RLT-74.** CORE RLT-35; PROP RLT-54 and adapters; OFFER RLT-66a. | Shared source and new shapes. **“OFFER off keeps parcel facts and hides sales.”** Test TTLs, one load, strict years and future dates. **“FY2027 assigns only four allowed school types.”** Test repeated access, ambiguity and provenance; inherit PROP bounds, privacy, authorization and UI proof. | None; JSONB shapes only. | Review terms and activation. Disabled attendance does not complete RLT-74. Owner deploys. |

No MD DDL. Shared schema changes return to RULES or PROP. Neon has no migrations table: additive changes only, db:generate then reviewed new-statements-only script with owner OK. Never db:migrate or replay. Owner deploys production.

## Open questions for the owner

**None new.** PA’s public-source reuse question also covers A4 and amlegal before snapshots or quotations; use permitted government evidence meanwhile. Existing RULES budget, privacy and LEGAL gates remain upstream. Incremental spend **$0**.
