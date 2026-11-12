# Offer options

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes implementation. |
| **Spec path** | `docs/specs/offer-options.md` |
| **Tracking** | [RLT-14](https://linear.app/jongodb/issue/RLT-14), P2 OFFER; outcomes [RLT-66](https://linear.app/jongodb/issue/RLT-66), [RLT-67](https://linear.app/jongodb/issue/RLT-67), [RLT-68](https://linear.app/jongodb/issue/RLT-68). |
| **Depends on** | [Vision](product-vision.md#offer-options), Principles 5, 7–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [COST](cash-to-close.md), [PROP](property-facts.md), [PA](state-pa.md), [NOTIFY](notifications.md), [CI](ci-hardening.md), [DEAL #22](https://github.com/JongoDB/realti/pull/22), [DOCS #23](https://github.com/JongoDB/realti/pull/23). |
| **Scope** | Recorded sales, household options, agent snapshots and draft fill. LEGAL gates production; no valuation, acceptance prediction, rights advice, contract or money movement. |

## Problem and decisions

The household can ask an agent to prepare an offer today, but cannot compare proposed terms and costs together. Recorded transfers can be nonmarket transactions; listing prices are not sold prices; deposits must not be charged twice.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Two deterministic options from household-entered ranges; optional AI explains them. | Useful at $0 with AI off, without an automated valuation. |
| Comps provide context, never set or adjust the price band. | Recorded price and physical similarity cannot establish condition, concessions or current value. |
| PA starts with Allegheny, MD with MDP/SDAT, NC with downloaded Mecklenburg records. | Identifiable sources, explicit coverage and terms, no statewide-completeness claim. |
| Reuse PROP fetching/storage, COST arithmetic, RULES norms and DOCS AI controls. | Preserve their boundaries instead of competing engines. |
| ATTOM stays disabled even with a key. | Trial rights do not permit production use; Premium comps needs a quote. |
| Household-supplied dated interest rate; no market-rate fallback. | An advertised average is neither this loan nor a rate lock. |
| Buyer alone opts in, shares and fills requests; partners view/edit inputs/generate. | Preserve CORE's offer/grant authority. |
| Share frozen named-agent snapshots in-app; extra exact request terms use existing notes. | No live financial access, new mail category or incompatible offer schema. |
| LEGAL gates deterministic and AI options equally. | Free use, arithmetic and notices do not decide licensing. |

**Read 2026-11-12:** main **43dc0b1** has CORE/RULES tables, search membership auth and Census/PROP, no Plan/Deal commands. Search is a home list; detail composes Census/PROP. Listing reads populate current saved facts; no price history/read dates. Photo backfill changes no facts.

`offer_intents`: exact price, four contingency booleans, other text/note; no credit/deposit/closing columns. `lib/offers/transition.ts` owns statuses/mutations/mail and one open request (draft/sent/acknowledged). `read.ts` hides drafts from agents/all offers from family. Acknowledgement is receipt, not a contract.

Read pending branches: **RLT-34 #15 a0f0871** (Plan/Deal guards/commands/locking, `originOfferIntentId`), **RLT-37 #24 7ff8714** (public evidence/reservations), **DEAL 3ffc0dd**, **DOCS 99ee7f4** (shared AI interface/separate document allowance). No private OFFER input enters public RULES ingestion/`RuleAI`.

## Entry, opt-in and wording

After legal release, buyer/partners get **Offer options** beside the existing request on home detail. Off for all new/existing searches. Buyer enables with an unchecked acknowledgement and **Turn on Offer options**:

> Offer options compare planning ranges using your figures and available public records. They do not tell you what to offer or predict acceptance. AI explanations are optional and can make mistakes. This is not legal advice. Only you and your partners see options unless you choose Share with agent. Choosing an option fills a draft; nothing is sent.

Record server actor/time/notice version once per search; a material notice change requires fresh acknowledgement. Buyer can turn off generation, AI, sharing and option-based draft fill. Household may still read saved results labeled **Offer options are off · Saved result from <date>**; existing agent snapshots remain until revoked. Disclose that before turning off. Ordinary offers remain usable. No paid-tier gate.

Every result, estimate/subtotal, gap and shared snapshot, including deterministic content, visibly shows:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

Labels: **Offer options**, **Planning range**, **Trade-offs**, **Calculated without AI**, optionally **AI explanation · Independently checked**. Never recommendation, best offer, fair value, acceptance odds or **you should offer**. No preferred/preselected option. Rights/refunds/interpretation become **Ask your agent/attorney**. No agent: **Review with an agent or attorney before you submit.** No referrals or professional payment requirement.

Order: property/listing evidence and gaps, inputs, two options, shared snapshots. Each option shows all terms, cash/payment effects, reasoning and linked sources/dates. Preserve upstream rule badges/warnings and source-date precision. Calculation/entry time never substitutes for source vintage; absent dates say **As-of date: Not on file**.

Copy: `lib/copy/offer-options.ts`; existing tokens, semantic lists, labeled fields, text statuses, 44px controls. One column at 320px/200% zoom; keyboard/dialog focus, announced saves/errors, preserved input and loading/off/partial/stale/unavailable/retry states.

## Comps: evidence, coverage and access

Provider pages/metadata checked **2026-11-12**. Recheck terms/schema in RLT-66; source period ≠ retrieval. No RULES/legal approval follows. 403/challenges stay unavailable, no bypass/host substitution.

| Source/coverage | Access and contents | Cadence, terms and observed dates |
| --- | --- | --- |
| **PA, Allegheny:** [WPRDC sales](https://data.wprdc.org/dataset/real-estate-sales) | CKAN DataStore `5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1`: `PARID`, situs/unit, `SALEDATE,RECORDDATE,PRICE`, deed book/page, sale validation code/description; recorded sales since 2013. Nonmarket/multiple-parcel sales require exclusion; recording can be late. | Daily; CC0 plus WPRDC as-is/data-use agreement. Resource modified **2026-11-12**. No complete-history guarantee. |
| **Allegheny attributes:** [assessments](https://data.wprdc.org/dataset/property-assessments), [centroids](https://data.wprdc.org/dataset/parcel-centroids-in-allegheny-county-with-geographic-identifiers) | Assessment API resource `65855e14-549e-4992-b5be-d629afc676fa`: join `PARID`, select `USECODE,FINISHEDLIVINGAREA`, situs/unit, `YEARBLT,ASOFDATE`. Centroids `3fab7152-3f11-4788-8372-4c33f86ea813`: join `PIN`, select only `LAT,LONG`. | Both CC0/WPRDC terms. Assessments change daily/publish monthly, resource modified **2026-11-07**. Centroids nominally once/twice yearly, latest file **March 2025**, modified **2025-03-07**, NAD83. Missing/split parcel match is a gap. |
| **MD statewide:** [MDP/SDAT Parcel Points](https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0), [publisher/terms](https://www.arcgis.com/sharing/rest/content/items/042c633a05df48fa8561f245fccdd750?f=json) | Selected REST `/query` source has `ACCTID,ADDRESS,STRTUNT,CITY,ZIPCODE,CONVEY1,TRADATE,CONSIDR1,LU,STRUBLDG,SQFTSTRC,YEARBLT,PTYPE,MDPVDATE,SDATDATE` and points. One latest transfer/account, not full history. Bounded query succeeded; sampled editions **MDPVDATE=2025AUG, SDATDATE=2026AUG**, not today's data. | SDAT linkage date `SDATDATE` and parcel-product edition `MDPVDATE` differ; preserve both. Publisher gives no guaranteed live-service cadence; [MDP methodology](https://planning.maryland.gov/MSDC/Documents/Sale_Data/SalesMethodology_CY2024.pdf), prepared August 2025, describes monthly upstream SDAT sales files, not this service's guaranteed update. Catalog modified **2026-06-24**, not sales-through. Terms permit distribution retaining metadata/State attribution, as-is/no maintenance guarantee. |
| **MD alternatives evaluated** | [Rolling sales catalog](https://www.arcgis.com/sharing/rest/content/items/1de3b1a6cffb4d168920e5beee884435?f=json) selects a service that returned 403; no silent fallback there. [Socrata ed4q-f8tm](https://opendata.maryland.gov/Business-and-Economy/Maryland-Real-Property-Assessments-Hidden-Property/ed4q-f8tm) has three transfer segments; public metadata but data query 403, [notice](https://opendata.maryland.gov/stories/s/Maryland-Real-Property-Resources/x8p6-5dqp/) requires an account/license. [SDAT search](https://sdat.dat.maryland.gov/RealProperty/Pages/default.aspx) forbids automation. | Rolling sales catalog modified **2025-01-09** is not data vintage. Socrata says monthly/Public Domain, rowsUpdatedAt **2026-11-06**, not an override of access terms. No account, trial, scraper or alternative adapter in this spec. |
| **NC, Mecklenburg:** [download catalog](https://maps.mecklenburgcountync.gov/openmapping/data.html), [CAMA](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcels_with_CAMA_Data.html), [ownership dictionary](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcel_Ownership_Data.html) | Download Tax Parcel Sales; exact parcel-ID join to downloaded CAMA/parcel location. Historical date/amount/deed/validity, residential type and heated area. CAMA documents `parcelid,address,heatedarea,saleprice,saledate,validsale`; ownership dictionary describes excise-derived price. Never keep grantor/grantee/owner fields. | Catalog sales extract **2026-10-29**, ownership **2026-10-30**; CAMA metadata revision **2024-06-05**, daily generally weekdays with recording lag. [Current policy](https://maps.mecklenburgcountync.gov/openmapping/index.html) permits downloaded copies/commercial reuse but prohibits commercial reliance on live APIs/map services: **prepared files only**. Retain attribution/metadata/as-is/deed-verification caveats. Default CC0 is not a live API license. |

RLT-66b pins actual permitted NC headers/dictionaries, validity, geometry/area units and join cardinality; unknown mapping is `no_dataset`, no live fallback. MD arm's-length single-parcel codes: **CONVEY1 1,2,3**. PA uses dictionary-valid market codes; unknown excluded. Area measures must be equivalent, not merely similarly named.

### Excise precision and missing coverage

[NC G.S. 105-228.30(a)](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_105/GS_105-228.30.pdf), checked 2026-11-12, charges $1 per $500 **or fraction** of consideration/value, paid by transferor before recording. If only state stamp tax `T` whole dollars is known, integer-cent consideration is **[50000×(T−1)+1,50000×T]**, labeled **Consideration inferred from excise stamps**. Never call the upper endpoint exact. Exempt/zero/partial-interest/multiple-parcel/combined-local-tax records cannot establish this interval. A county exact recorded consideration stays exact; a reported stamp-derived amount without the underlying basis says **Exact consideration not on file** and is excluded from numeric comparisons. This precision adapter is not a second COST tax engine.

A recording date alone shows **Recorded <date> · Sale date: Not on file** and is not a dated comp. [NC OneMap](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1), checked 2026-11-12, includes sale date but no sale consideration/excise field: it supplies no statewide priced comps. No NC-wide deed scraping. Unregistered counties/states, limited publication, missing context or unavailable MD show **Comparable sales: Not on file · Ask your agent for recent comparable sales, or your county recorder for recorded transfers**. National scenarios still work. Consume RULES' `sale_price_publication` and actual coverage; do not repeat an unverified nationwide “11 states” count.

### Selection and display

Product filters, not appraisal standards. Reviewed source/type maps are data; no state branches or people/school/crime filtering.

1. Require current CORE point, saved type/living area (origin/date shown), and the unique subject identity below. Edits use existing Edit facts; no extra geocoder. Same type, positive single-property market sales, **≤1 mile/180 calendar days/80–120%** subject living area. Include boundaries, exclude subject parcel/unit/future sales. Unknown/unsupported type or incomparable building-area measure is a gap.
2. Fewer than three matches expands once to **≤3 miles/365 days/70–130%**, retaining original matches and labeling expanded ones. No further expansion or cross-state substitution; source coverage ends at its county boundary.
3. Deduplicate parcel/unit + sale date + deed; repeated multiple-parcel consideration is excluded without explicit individual allocation. Conflicting amounts are unresolved, not two comps. Keep most recent eligible sale per parcel. Rank initial before expanded, distance, relative area difference, date descending, source key; show **10** maximum.
4. Each record: situs/unit or parcel ID, exact price/labeled interval, **sale date**, distance rounded 0.1 mile, type/area/differences, linked source/record, source period and checked date. No client coordinates. Show filters and **Recorded sales selected by distance, date, type and size. Condition, concessions and contract terms may differ; confirm with your agent.** No adjusted value/average, acceptance likelihood or seller-motivation claim.

Fewer than three: **Limited comparable sales on file**. Valid empty: **No comparable sales returned within these filters · Ask your agent**. Disabled/unavailable/truncated is Not on file, never “no sales.” Retain prior same-context success with original dates and PROP's update-unavailable warning, excluded as fresh evidence for new results.

### PROP integration and NC preparation

**Subject identity:** resolve from the source's parcel inventory, independent of recent sales: PA assessment `PARID`/situs/unit; MD Parcel Points `ACCTID,ADDRESS,STRTUNT,CITY,ZIPCODE`; NC downloaded parcel inventory. Normalize situs by trim/uppercase/collapsed whitespace, extracting an explicit trailing APT/UNIT/# unit; use ZIP5, or city + resolved state if ZIP absent. No fuzzy street abbreviations, nearest parcel or owner lookup. Require exactly one parcel/account + unit; missing/ambiguous/multi-unit-without-unit match suppresses comps: **Property record match: Not on file · Confirm the address and parcel/unit with your county assessor or agent**. Do not depend on disabled Regrid. Exclude that identity and unresolved same-situs candidates. Claim keys use current address/type/area/source/dataset versions; store resolved identity/inventory edition as bounded provenance and include them in option input hashes. A refreshed identity change invalidates dependent results; no extra read-time fetch.

Extend PROP's strict source/fact/registration schemas with `sales.comparables` and a typed sales DTO beside existing groups. Reuse `property_fact_sources`, `sourceInputKey`, `ensureHomeFacts`, `boundedFetch`, `ChainBudget`, dataset injection and current-context reads. Add subject type/area hashes to the source key. Public recorded facts retain PROP's home visibility, including family; no option input/conclusion/result enters this DTO.

Allegheny: fixed-template CKAN `datastore_search_sql` resolves subject identity from assessments, then joins the registered sales/assessment/centroid resources. MD: one exact-situs Parcel Points `/query` for subject identity, then a spatial `/query` for recent transfers, explicit outFields/outSR=4326; both share the source deadline/byte budget. Filter bounding box/date/area/mapped type/validity. Validate numbers; identifiers/SQL come only from reviewed templates, never clients. Fetch at most **101 candidates**, deterministically ordered by distance/date/id; exact great-circle distance filters locally. Extra row/truncation returns incomplete coverage, never a complete nearest-set/no-sales claim. Unknown fields/codes are discarded; HTTP-200 errors fail. No party columns requested.

Keep PROP's **3s/source, 1 MiB aggregate response, two concurrent requests, 24s chain, 30s lease, 24h failure cooldown/429 rules**, no inline retries. Successful comps TTL **24h**. Existing add/edit/detail continuation and polling only; Generate/list/poll adds no fetch or second chain. Recheck address/raw tuple, type/area, source/schema/dataset, authority and attempt before writes; no locks over HTTP. Disabled sources never return cached values or fetch, even with keys.

NC uses **`scripts/property-facts/prepare-sales.ts`** under PROP's offline rules: permitted catalog downloads, one in flight/≥1s spacing, 30s metadata/10min file deadlines, one transient retry, resumable stop on 429/schema mismatch. No downloads in requests/build/CI/deploy or access bypass. Reduce locally, exact unique parcel joins, whitelist immediately, delete raw archives. Unknown unit/building/price allocation rejects the record.

Publish `data/property-facts/sales/<countyFips>.json` and manifest: provider URLs/metadata/terms, extract/sales-through dates or unknown, check/retrieval times, hashes, schema/parser, units/type/validity mapping and exclusion counts. Keep **365 days** usable sales/situs/point/type/area plus a compact full-parcel subject index (normalized situs/unit tuple hash → parcel identity, no people), so unsold subjects still resolve. Both fit **32 MiB/county,64 MiB total** server-side prepared files, not archives in Neon. Generate ZIP and city/state lookup keys where available, retaining full SHA-256; duplicate/colliding keys remain ambiguous. Initial `37119`; absent/unproven/oversized files yield no_dataset. Weekly local preparation PRs, no scheduler/SLA; Update due after seven days, exclude over-30-day files from new results. PROP selects candidates locally under its normal deadline and 32 KiB/source output cap; new dataset hash invalidates cache.

PROP's positive schemas/recursive privacy guard cover reductions, cache, options, shares, props and AI. Reject buyer/seller/grantor/grantee **identity/contact fields**, including nested/case/punctuation aliases; legitimate seller-credit terms and authorization role enums remain allowed. Drop party names, occupancy/ownership, homestead, mortgage, personal addresses, demographics/scores before persistence/AI; publisher organizations and situs are allowed. No raw responses/deeds.

### ATTOM decision

Checked **2026-11-12**: [pricing](https://www.attomdata.com/solutions/delivery/property-data-api/pricing/) starts Basic at **$500/month**; Premium sales comparables/expanded history needs a quote and license-specific endpoints/coverage. [API trial](https://www.attomdata.com/solutions/delivery/property-data-api/) is 30 days, no permanent free production allowance. [Developer terms V07052018](https://api.developer.attomdata.com/legal) are internal evaluation only, restrict publication/database building, cap trial caching at 24 hours and require destruction on termination.

**Defer paid activation; disabled descriptor only, even with a key.** No account/trial/call/AVM/automatic fallback. A later approved activation requires written exact-state/county coverage, recorded-vs-estimated prices, production display/snapshots/AI, storage/export/backup deletion, attribution and usage terms. Do not assume every nonpublic sale exists in vendor data. Published floor **$500/month/$6,000/year**, Premium may exceed it; paid use remains an owner question.

## Listing context and planning inputs

| Input | Provenance, freshness and gaps |
| --- | --- |
| Saved price | `homes.price_cents`: **Saved listing price** or **Household-entered price** only with known provenance. CI RLT-32's listing receipts help when present; absent `user` does not establish listing origin. No field-specific date today: **As-of date: Not on file**. Save/updated time is not price-as-of. |
| Price history | Current listing read extracts no historical events; **Price history: Not on file · Open the listing or ask your agent**. No automatic re-read, history table or inference of price cuts from recorded transfers. |
| Days on market | Saved `days_on_market` from explicit listing `cumulativeDaysOnMarket`/`daysOnMarket` or edit. No periodic refresh/read timestamp; **Saved days on market · As-of date: Not on file · Ask your agent for current listing history** unless dated evidence exists. Never increment by elapsed time or infer a listing start. |
| Price/credit/deposit/closing ranges | Household enters low/high price, requested seller credit, **total** earnest money and closing-date window. No default price/percentage/30-day close. Brief max may appear as a search preference, not a confirmed offer ceiling. |
| Budget/cash | Optional purchase-price, funds-through-closing and monthly **planning ceilings**. They are targets, not verified assets/affordability. Collect no income, bank balance, composition, credit or underwriting data. |
| Financing/down payment | PLAN financing and COST's explicitly selected dollars/BPS, with their context/source; cash uses full price. Unknown is not a loan-type minimum. |
| Rate/payment inputs | Dated household/lender/LE annual **interest rate**, fixed/other product and term; optional dated tax/insurance annual ranges, monthly mortgage insurance and HOA. Unknown differs from explicit zero/Not applicable. No rate feed, APR default or lender account. |
| Contingencies/state terms | Explicit include/do-not-include/not-applicable/unknown elections. Applicable fees/periods use RULES declared keys, eligible cited effects, status and general timing/refund/credit treatment. No form/customary amount or waiver defaults. |

Use PLAN RLT-44's **sole intake writer** with provenance/asOf, server recorder and revision; optional home/address `offers` namespace ≤**8 KiB/home** inside PLAN's **128 KiB** cap, preserving COST and other namespaces. Price 1–10,000,000,000 cents; other money nonnegative up to that cap, ordered endpoints. Interest rate: integer millionths of one percent, 0–100%; term 1–600 months. Closing dates ordered, valid, not before generation date in property zone (labeled UTC if unknown), window ≤90 days. Zero is known.

Generic pack fees include NC due diligence through data, never an NC branch. Unknown fee amount/treatment/applicability says **Not on file · Ask your agent or attorney**. No pack: **State-specific terms: Not on file · Ask your agent or attorney**; national scenarios still work. Never interpret rights/refunds, invent RULES confirmation or reproduce members-only form text.

## Building and comparing two options (RLT-67)

### Ranges and construction

Ranges are inclusive cents/date endpoints or explicit categorical choices, **proposed terms to discuss**, not confidence intervals, values or lender limits. Equal endpoints say **One entered figure/date**. Contingencies use Include/Do not include/Not applicable/Not on file, never a numeric protection score.

Require entered price, credit, earnest and closing ranges; absent input shows each missing row/follow-up and **Complete the planning ranges to compare two options**, no complete/share/choose claim. At least price or credit must vary; otherwise **These terms describe one scenario. Widen a planning range to compare two options**. Other missing facts retain two **Options with information not on file**, not invented completeness. Draft fill requires explicit request terms below.

Let `Pmid=floor((Plo+Phi)/2)`, `Kmid=floor((Klo+Khi)/2)` using integer/BigInt arithmetic:

| Option/order | Terms and plain reasoning |
| --- | --- |
| **Lower price range** | Price `[Plo,Pmid]`, credit `[Klo,Kmid]`. **This uses the lower part of your price and credit ranges. Compare the loan amount and funds required below.** |
| **Higher credit range** | Price `[Pmid,Phi]`, credit `[Kmid,Khi]`. **This pairs the higher part of your price range with the higher part of your requested credit range. A seller may decline a credit; your lender must confirm what can be used.** |

Earnest money, contingency elections, closing window and applicable fee/period ranges remain the same on both. Identical credit uses title **Higher price range** and reasoning that only price varies; identical price explains that only credit varies. Deduplicate identical full term sets; never invent a third. No option is preferred. Comps/DOM/history provide sourced context and gaps, never change the entered range; no adjusted market value. Numeric comp comparisons require exact amounts or interval-overlap language. Every reasoning sentence links its actual input/result/source.

Generation is an explicit action without fetching. Hash server-selected home/address/type/area, listing values/provenance, intake/COST revisions, comps/dataset/date, rule/evidence/status versions, calculation version and as-of date. Reauthorize/recheck at commit; changes yield **Inputs changed · Review and generate again**. Saved results keep original dates/warnings; stale results cannot be newly shared or used to fill drafts. No silent saved-result/draft recomputation.

### COST and range effects

RLT-67 adds a **hypothetical scenario adapter to COST RLT-48's pure estimator**, not a second calculator. Consume immutable COST inputs, proposed price/credit/deposit/fees/closing, preserving all COST lines, quote/LE overlap, rounding, allocations, source/status, credit treatment and completeness rules. Proposals never become professional/document-confirmed facts, actual events or paid deposits. Write no COST/PLAN/Step values.

Household explicitly selects any declared taxable base to model from proposed consideration and matching **planned** closing event. No automatic price→tax-base/window→actual-date mapping. Reconfirm quote/LE applicability to the scenario; otherwise COST Needs confirmation applies. Requested seller credit reduces costs only with professionally reported permitted treatment/cap/eligible categories, once and no more than eligible costs. Unknown treatment/cap: **Requested credit effect: Not on file · Ask your lender and title company**, with a **Before requested credit** subtotal.

Show **Funds before closing**, **Estimated funds at settlement if proposed deposits have been paid**, and **Total remaining funds through closing**. Proposed total deposit includes already-paid money; model only its unpaid remainder before closing, reject a total below paid amounts. Price-credit deposits/fees reduce settlement once with confirmed treatment; never also a closing charge or loan reduction. Paid funds are excluded from remaining funds. Conditional/unknown credit/timing remains a gap; reuse COST's negative-result review, not a refund claim.

Evaluate all price/credit/deposit/fee endpoints and every date in the ≤90-day window; include relevant RULES tax-band/effective-date boundaries. Bound over COST scenarios/provider ranges with correlated inputs and record extrema inputs, not hundreds of copies. Maximum **4,096 evaluations**; exceedance asks for narrower ranges, never sampling a claimed complete total. Any unresolved slice yields **Known costs subtotal range · Some costs are not on file**, not a complete upper bound. For arithmetic between boundaries, the adapter must prove monotonicity of the chosen COST/RULES formulas; otherwise return an unresolved range instead of assuming endpoint extrema.

Compare to COST's confirmed current planning price/terms with the same dated assumptions: absolute outputs plus **Change from your current planning estimate**. Difference interval `[optionLow−baselineHigh,optionHigh−baselineLow]` means possible range, not guaranteed savings. No baseline: **Comparison: Not on file · Confirm a planning estimate with your lender or title company**. Incomplete sides compare only common sourced known components labeled **Change in known components**. Ceiling labels: **Above your entered planning ceiling**, **Range crosses your entered ceiling**, or **Within your entered ceiling for known components only**. Funds ceiling uses total remaining through closing; never say affordable/qualified/enough cash.

### Monthly payment

Rate: household's dated lender/LE or explicit assumption, **<rate>% · <source> · As of <date> · Not a rate-lock or loan offer**. Missing rate/source/date/term: **Monthly payment: Not on file · Ask your lender for current loan terms**. Use interest, not APR ([CFPB](https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-a-mortgage-interest-rate-and-an-apr-en-135/), reviewed 2026-08-28, checked 2026-11-12).

Fixed fully amortizing loans: principal `L=price−COST-selected down payment`; monthly rate `r=annual fraction/12`, term `n` months. P&I **`L*r/(1−(1+r)^(-n))`**, or **`L/n`** at 0%, final cents half-up. Reject overflow/negative principal; zero loan gives $0 P&I. Other products/financed fees/ARM/balloon require a dated explicitly applicable lender payment range, no fixed-loan simulation or seller-credit rate buydown. Earnest/credits never reduce principal.

Show P&I separately, then annual confirmed/entered tax/12, annual insurance/12, monthly mortgage insurance and HOA. Missing extras give **Known monthly housing costs subtotal**; do not add a disclosed total and its own components. PROP tax/year is context, not reassessed tax. Cash removes borrowing-only amounts, not tax/insurance/HOA. [CFPB Loan Estimate](https://www.consumerfinance.gov/owning-a-home/loan-estimate/) and [Closing Disclosure](https://www.consumerfinance.gov/owning-a-home/closing-disclosure/), checked **2026-11-12**, support these distinctions. Preserve their dates/qualifications and COST's scenario-applicability checks.

### Optional AI and its own allowance

**Explain these trade-offs with AI** is separate explicit consent, not feature opt-in. Preview provider and minimal proposed terms, permitted property facts and calculated outputs: **Send these figures to <provider> for an optional explanation. Your budget, cash ceiling and household notes are not sent.** No documents, IDs, names, address/point, raw intake/quotes/listing HTML, or licensed facts without answer-time permission. Missing rights/setup/budget leaves **AI explanation is off · These options were calculated without AI**. All ranges/costs/default reasoning work unchanged.

Reuse DOCS RLT-62's purpose/output-schema/input-hash/reserve-before-call contract and underlying RULES transport/check/privacy primitives. Keep `readDocumentWithAI` Document-only; extend the **same internal runner** with strict `offer_explanation` inputs rather than fake Documents/public sources or a new client. Register static output schema v1 and sanitized input hashes/notice/mutation identity; preserve Document source guards.

Output ≤**3 plain-text bullets/option,300 characters each**, every bullet referencing pinned input/result/source IDs. No changed terms/numbers, ranking, new fact, legal interpretation, confidence or imperative offer advice. Validate schema/references/content, then independent check; only pass publishes alongside deterministic reasoning. Sources are untrusted, no tools/URL following. Reauthorize each pass/publication; changed input/check failure/timeout/refusal keeps deterministic results. No auto-retry/model fallback.

One draft/check unit/result, upstream models/ceilings/deadlines/no-retention/accounting. Reserve **both passes before transmission**, shared beta/production **offer_options** monthly bucket starting **$0**, separate from DOCS `household_documents` and RULES budgets. Unknown billing retains reservation; a retry needs a new explicit reserved action. No training/fine-tuning/evals/feedback/embeddings/cache/prompt archive.

Rechecked **2026-11-12**: [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), Sonnet 5.5 $2/$10 and Opus 5.5 $4/$20 per million input/output tokens. Upstream 8k/4k input and 8,192 output ceilings reserve **$0.277760/pair**, including thinking; typical upstream assumption **$0.116**. Twenty explanations **$2.32 typical/$5.56 ceilings**. [Gateway ZDR](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) needs eligible Pro/Enterprise or owner-purchased credits; free credits alone do not qualify. OFFER privacy/input-rights approval is separate; a key/LEGAL clearance creates no budget. Default spend $0.

## Visibility, snapshot sharing and draft hand-off (RLT-68)

Authorize before computation/serialization, never CSS hiding. CORE's stored `realtor`→agent adapter and scope guards remain authoritative.

| Viewer | Access |
| --- | --- |
| Buyer | Inputs/results; opt-in/out, edit/generate/optional AI, clear, share/revoke, choose/fill draft. |
| Partner | Same inputs/results, edit/generate/optional AI; **Only the buyer can fill an offer request or share options with an agent.** |
| Agent | Exact explicitly shared snapshot in their current search-agent access interval. Existing sent/acknowledged/withdrawn request access; no drafts/current results/intake. |
| Lender/title/attorney/inspector/insurance | None through role, Step or Document grants. No general professional-share control here. |
| Family/friend | Never options/drafts/private financial fields, IDs or counts; no family-share action. |
| Anonymous/removed/wrong scope | CORE unauthenticated/not-found, no existence hints. |

### Share with agent

Buyer previews the two cards, selects one/both named current accepted search agents (no preselected arbitrary recipient) and confirms **Share this snapshot**. No invitations/pasted emails/listing-agent recipients. Missing: **Agent: Not on file · Invite your agent to share options**; drafting without one still works.

Immutable snapshot: address, generated/shared dates, proposed terms/ranges, reasoning/checked explanation, public comps/citations/limitations, cost/payment outputs and necessary assumptions/rate source/as-of, gaps and notices. **Exclude raw financial inputs, ceilings/down payment, household notes, Documents/quotes/locators and internal hashes.** Preview: **This shares these proposed terms and estimated costs, not your budget or private estimate inputs. Future edits will not update this snapshot.** Outputs can imply financing choices; show exactly what will be disclosed. A private DOCS-derived figure/source-category/date needs explicit buyer confirmation in this preview, without title/quote/link; otherwise **Not shared · Ask the household** and incomplete output. Snapshot grants no access to upstream resources.

Bind recipients to **user + membership UUID + accepted-invite epoch** using CORE's current-invite adapter. Every read requires current active realtor membership and matching epoch; removal/reinvite/household-role change cannot revive shares even when old code restores the same membership row. No legacy trigger extension/role-wide sharing. Later agents need a new share. Buyer can revoke one/all recipients, effective next read; **A recipient may already have read or copied this snapshot**. Household can read/revoke while options are off.

Agent reads **Shared offer options · Snapshot from <date>** and **Discuss these options with the household; this is not an offer request**, no choose/acknowledge/send or live update. Link from their Offers/home surface; separately guard snapshot DTO/counts. **No share mail/push/journal/feed/digest**: NOTIFY excludes offers/options. Existing Send/Acknowledge/Withdraw mail semantics and NOTIFY's shared metering remain.

### Fill the existing request

Buyer **Use this option in a draft** first chooses exact price/credit/total earnest/closing and applicable fee/period values **within ranges**, with explicit contingency elections. No midpoint/zero preselection or unknown→false. Out-of-range edits require regeneration or the existing manual form. Unknown request elections/fee amounts require entry or reported professional not-applicable. Missing state guidance requires **I will review the missing state-specific terms with my agent or attorney**; never claim fully known state terms.

Fill OfferSheet price/booleans/other contingency and prepend an editable plain-text note block: exact credit, earnest, applicable fee/period labels/values, closing date, generation date and **Planning terms to review with your agent; not a signed offer**. Block ≤**1,200 chars**, ≤**10 extra fees/periods**, entire existing note ≤2,000 and other contingency ≤500. Preserve existing note text; overflow asks to shorten before filling, no truncation/overwrite. Include no budgets, cost totals, AI prose, down payment, private evidence or option-result capability. Old readers/send emails therefore carry all extra terms without new offer columns.

Selection fills a **local draft preview** only. **Save draft** uses existing `applyOfferAction(create|update)`; Send stays a separate explicit existing action. No agent: **Start a draft**, **Review with an agent or attorney before you submit**, Send waits for accepted agent.

No open request: new draft preview. Existing draft: field comparison and **Replace draft terms**, retaining notes. Sent/acknowledged: **An offer request is already open for this home · Review it before starting another**, no second draft. Withdrawn permits a new one. Extend the existing command with optional expected-draft-id/status/terms-hash checks for this caller, under its existing home advisory lock; stale edit/send/delete returns **This offer request changed. Reload before saving** atomically. Keep manual callers and partial unique index behavior. Regeneration/opt-out/revocation never rewrites ordinary saved drafts.

No status/recipient/Plan-date/completion/Deal change. RLT-34's `originOfferIntentId` is provenance; DEAL's confirmed signed contract starts a Deal. Notes are not structured contract/lender intake.

## Shipping gate and counsel packet

**RLT-18/LEGAL (P3) blocks production options, including deterministic output and option-derived sharing/draft fill.** This spec decides no legality or free/private-owner/disclaimer exception.

One server `offerOptionsAvailability(context)` guards reads/actions/AI/share/fill. `OFFER_OPTIONS_ENABLED` defaults false. True also requires a reviewed **nonfixture per-state clearance** linked to completed RLT-18 counsel review, identifying spec/behavior version, scope/restrictions, date and memo. Reviewed `data/offer-options/legal-clearances.json` starts empty; generic state-data validation, no state code. Unknown state/missing/withdrawn/incompatible clearance denies. RULES private-use/Confirmed/readiness, opt-in, keys and owner identity cannot bypass it. Preview/beta also stays off without actual clearance; only CI's guarded nondeployed local mode accepts synthetic fixtures.

Before clearance: household-only **Offer options are not available yet · You can still prepare an offer request with your agent**. No direct-call/result/snapshot replay bypass. Withdrawal blocks option/snapshot reads/new mutations; ordinary already-created requests retain existing guards. RLT-66 public facts and RLT-68 schema/guards/manual-flow plumbing may land behind the gate. Owner enables/deploys only after counsel clearance and any required brokerage/behavior changes; merge enables nothing.

Primary law checked **2026-11-12**; exact counsel questions:

| Authority | Questions for LEGAL |
| --- | --- |
| [PA §201, 63 P.S. §455.201](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1980/0/0009..HTM#19800009u201s) | Are selected comps with individual price/credit/payment ranges or explanations brokerage/CMA/BPO/regulated valuation? Does later pro-tier revenue constitute consideration despite free buyer use? What entity, supervision or behavior changes are required? |
| [MD BOP §17-101(l), pp.2–3](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-101.pdf) | Does assisting a household to obtain property for consideration cover this behavior/revenue model? Do deterministic output, AI prose or agent hand-off change the licensing result? |
| [NC G.S. 93A-2(a),(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_93A/GS_93A-2.pdf) | Is this buying/negotiating for others for valuable consideration? Does any exception actually apply, or is licensed entity/supervision required? |
| [12 U.S.C. §5481(6),(15)(A)(viii)](https://uscode.house.gov/us/usc/119-124/t12/s5481/), [§5517(b)](https://uscode.house.gov/us/usc/119-124/t12/s5517/) (text through **2026-10-15**) | Are individual price/credit/funds/payment comparisons financial advisory/covered services, beyond the general-publication exception? Would an actual licensed brokerage route qualify for §5517(b), with its financing limitations/exceptions? Licensing alone is not an answer. |
| State advice/consumer-protection/source rights | Does selecting/explaining contingencies, fees, periods or refunds cross into advice on rights? Approve both notices, snapshot/draft copy, source/commercial rights and any state restrictions. |

[Real Estate News, 2025-05-16](https://www.realestatenews.com/2025/05/16/zillow-soft-launches-offer-strategies-feature-on-listings), read as **reported precedent**, describes Zillow price scenarios/odds and partner-agent connection. It is neither primary evidence of legality nor authority for Realti's behavior. No probabilities or agent routing here.

## Data, commands and deletion

Reuse PLAN `offers` intake, PROP source cache/files, RULES evidence, offer rows/notes/events and DOCS shared jobs/usage. Store buyer opt-in/notice/revision in an optional **`plans.facts.intake.offerOptions`** search-level namespace through PLAN's sole writer (not a new settings table), within its 128 KiB cap; absent means off. New result/share storage is needed because offers/Documents represent different resources.

| New table | Minimum invariant |
| --- | --- |
| `offer_option_results` (RLT-67) | Home PK/FK cascade, Plan FK cascade, address/input/config hashes, schema version, generatedAt, nullable generator FK SET NULL; one current result JSON ≤**64 KiB**, exactly two option keys, bounded ranges/output/extrema/source references/dates/warnings/reasoning, optional checked explanation/job reference. No raw intake/prompts/Documents. Replace only on explicit generation/CAS; no automatic history. |
| `offer_option_shares`, `offer_option_share_recipients` (RLT-68) | Share UUID, Plan/home FKs cascade, mutation UUID unique/Plan, immutable safe snapshot JSON ≤64 KiB/schema/result hash/generated/shared dates, nullable buyer FK SET NULL. Recipient `(share_id,user_id)` key, user FK cascade, membership UUID/epoch snapshots, granted/revoked times. No membership FK interfering with legacy deletion or automatic restoration. |

UUIDs, UTC operation times, indexed FKs/checked text/strict JSON; no legacy role/check changes. Under CORE lock order (legacy locks before Plan), recheck scoped authority, input/status revisions and exact recipients, then result/share rows in stable order. Compute outside locks, compare hashes before commit. Share mutation retries return the same snapshot. No network under locks. Draft writes use existing locking/one-open fence, never acquire legacy locks after a Plan lock.

Rendering/prefetch/polling is read-only, no Plan provisioning/result writes/AI. Actions ensure Plan after authorization, write/revalidate. Dynamic components/request-local React cache only, no shared auth/financial/cookie cache. No new handler/cron/queue or `after()` generation. After `npm ci`, read installed Next **16.4.6** `after.md`, `15-route-handlers.md`, `caching-without-cache-components.md`; keep PROP's existing 90s route/single bounded continuation.

Clear only this home/address `offers` namespace/current result; disclose that COST, signed Deal facts, ordinary drafts and frozen shares remain, with separate revoke controls. Home deletion cascades results/shares and clears corresponding OFFER intake. Address changes mask old results; shares retain their address labeled **Earlier property address snapshot**, unusable for new draft fill. Plan/search deletion cascades; nullable actors permit erasure. TRUST owns export/retention/backup deletion, no new deletion deadline. No silent removal of shares for capacity. CI logs/stdout/Sentry: opaque IDs/static codes/counts/duration only, no amounts/addresses/SQL/URLs/hashes/prompts/source bodies; no financial or option events in broader PLAN/NOTIFY feeds.

## Verification and PR plan

Tests start red in **`describe("docs/specs/offer-options.md", ...)`**, then implementation and `/review` with no open findings. Vitest/PGlite/fake clock/source/AI and guarded Playwright/axe; races use disposable separate-connection local Postgres. No Neon/live mail/providers/household fixtures.

Only RLT-66 splits: bulk preparation/rights/quality evidence deserves separate review from live integration. Keep its outcome issue; create a split tracker after approval, not here. 66a → 66b; 67/68 may land behind the closed gate, integrating when both exist.

| PR / dependencies | Changes | First failing test | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-66a: PA/MD sales.** PROP **RLT-54**, CORE **RLT-35**, RULES **RLT-36/104/37** evidence. | PROP source/schema/DTO, subject-key fence, Allegheny join, selected MDP/unavailable source, national gaps, disabled ATTOM. | `tests/property-facts/comparable-sales.test.ts`: **“A multi-parcel transfer is excluded and every comparable retains its source and sale date.”** | No DDL, PROP JSONB. Owner reviews terms/metadata and deploys; failed source access shows its normal gap. |
| **RLT-66b: NC prepared sales.** 66a/PROP preparation. | Download/mapping manifest, reduced county files/local adapter, stamp precision/gaps. | `tests/property-facts/prepare-sales.test.ts`: **“Stamp-derived consideration is a range and no commercial home request calls a county live service.”** | No DDL/Neon bulk import. Owner reviews actual permitted download/mapping and periodic preparation PR; missing evidence leaves no_dataset. |
| **RLT-67: Options/effects.** CORE **RLT-103/34**, PLAN **RLT-44**, COST **RLT-48**, RULES **RLT-36/104/37**, PROP 66a/b. Optional AI: DOCS **RLT-62**, RULES **RLT-38**. | Builder, COST adapter/envelopes, monthly math/UI, legal policy/empty clearance data, shared optional explanation purpose/zero-default allowance. | `tests/offer-options/options.test.ts`: **“With every paid key absent, two entered ranges produce cited options without advice.”** Availability: **“An enabled flag and household opt-in cannot expose options without LEGAL clearance.”** | Result table; only necessary nullable shared-job additions coordinated with DOCS. Owner OK/applies new SQL. Production off until RLT-18/required changes; AI spend/privacy separate. |
| **RLT-68: Opt-in/share/fill.** CORE **RLT-34**, PLAN **RLT-44**, existing offers; integrate 67 UI. | Setting/notice, snapshot preview/epochs/revocation, agent read, exact-term note fill/expected-draft checks, existing Save/Send. | `tests/offer-options/handoff.test.ts`: **“Choosing an option fills a private draft and sends nothing.”** Sharing: **“A removed and re-invited agent cannot read an earlier snapshot.”** | Share/recipient tables; no offer_intents DDL/status/role changes. Owner OK/applies SQL, accepts sharing privacy policy, deploys manually; gate remains closed. |

Remaining acceptance, allocated to the owning row above:

- **66:** Filter boundaries/expansion/order/dedupe, unique subject exclusion (including a subject with no recent sale), ambiguous units/identities, unknown types/codes/units/joins, 101st row/truncation, 403/429/disabled source, raw-address/type/lease races, source-vs-sale/record dates, NC mapping/hash/age/byte limits, recursive people-field rejection and family public-only DTO.
- **67:** Range split/identical/zero/missing, no comps/history/rate fallback, cash/unsupported-loan/overflow, COST credits/deposits/fees once, formula/date boundaries and evaluation cap, incomplete totals/baselines/ceilings, stale inputs, every CORE role, direct gate bypass, shared AI hash/reservation/privacy/check/failure and final-output/log canaries.
- **68:** Create/send/edit/share/revoke races, partner/family/wrong-scope denial, two/no-agent, unchanged snapshot after regeneration, private-source omissions, off/clear/reinvite, old-code note read/send, NOTIFY exclusion, phone/keyboard/axe and zero writes/spend on view.

Synthetic arithmetic: $400,000/20%-down/360 months gives **$888.89 P&I at 0%**, **$1,918.56 at 6%**, dated fixture assumptions, not market quotes. A credited $10,000 deposit changes timing, not principal. COST's $85,000 before deposit/credit becomes **$73,000** after $10,000 deposit/$2,000 usable credit; if deposit is unpaid, **$10,000 before closing + $73,000 settlement = $83,000 remaining through closing**, excluding separate services. Unknown treatment/timing/local coverage prevents completeness.

RULES **RLT-36/RLT-104/RLT-37** own engines/evidence/source rights; no OFFER confirmation or paid ingestion path. Live PA pricing consumes **RLT-41/42/115**, RULES **RLT-114** local coverage and COST's input dependencies. Missing rows give subtotals; MD/NC norms await P3 packs. RLT-49 program maxima are not proceeds. Reuse the shared rule-source component before/after RLT-40. DOCS storage/UI and DEAL creation are not prerequisites for deterministic options; DEAL **RLT-57/58/59** alone confirms contracts/dates. NOTIFY **RLT-55/56** metering/exclusions apply when present, no new delivery dependency.

Run relevant suites, typecheck/lint, applicable UI/concurrency checks. Schema rows: `npm run db:generate`/`npm run db:check`, fresh/pre-change local migration/apply-script/legacy tests, reviewed bounded idempotent **new-statements-only** apply script. Shared Neon has **no Drizzle migrations table**: additive tables/nullable columns only, owner OK/execution; never db:migrate/replay/startup migration/real-DB test/automatic backfill. Rebase metadata; rollback retains data/disables entry points. Owner alone deploys, merge deploys nothing.

Docs only, this file alone; Claude reviews/merges. GitHub Actions billing prevents jobs: leave billing/workflows alone and do not wait for CI. No product/tests/migrations/accounts/paid calls/settings/deploys in this task.

## Open questions for the owner

- **Licensing/legal:** recommend keep all production options unavailable until RLT-18/LEGAL answers the counsel packet, approves the exact copy/behavior and records per-state clearance; no assumption that $0 buyer pricing removes licensing obligations.
- **Snapshot privacy:** recommend buyer-confirmed, named-agent-only immutable snapshots containing previewed proposed terms and cost/payment outputs, excluding financial intake/ceilings/documents, with immediate future-read revocation and no share email; keep sharing off until accepted.
- **Optional OFFER AI spend/privacy:** recommend deterministic-only $0 initially; if desired later, approve its own **$10/month** shared cap (20 explanations about $2.32 typical/$5.56 at ceilings) and exact no-retention input rights, separate from DOCS' $25 household-document proposal and RULES budgets; free Gateway credits alone lack ZDR eligibility and no automatic credit purchase/top-up is authorized.
- **Paid comps:** recommend defer ATTOM; free 30-day evaluation does not permit production use, Basic starts $500/month/$6,000 annually and Premium comps needs a written coverage/rights/usage quote before any paid activation; public gaps stay visible with the key absent.
