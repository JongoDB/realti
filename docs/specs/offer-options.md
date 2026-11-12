# Offer options

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes implementation. |
| **Spec path** | `docs/specs/offer-options.md` |
| **Tracking** | [RLT-14](https://linear.app/jongodb/issue/RLT-14), P2 OFFER; outcomes [RLT-66](https://linear.app/jongodb/issue/RLT-66), [RLT-67](https://linear.app/jongodb/issue/RLT-67), [RLT-68](https://linear.app/jongodb/issue/RLT-68). |
| **Depends on** | [Vision](product-vision.md#offer-options), Principles 5 and 7–12; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [COST](cash-to-close.md), [PROP](property-facts.md), [PA](state-pa.md), [NOTIFY](notifications.md), [CI](ci-hardening.md), [DEAL](deal-timeline.md), [DOCS](documents.md). |
| **Scope** | Recorded sales, household planning options, agent snapshots and draft fill. LEGAL gates production. No valuation, acceptance prediction, contract or money movement. |

## Problem and decisions

Households need to compare proposed terms and costs before asking an agent to prepare an offer. Recorded transfers can be nonmarket transactions; deposits must not be charged twice.

Decisions made in this spec, including defaults pending the owner questions below:

| Decision | Reason |
| --- | --- |
| Build two deterministic options from household ranges, COST, budget and state norms; AI only explains them. | The feature works at $0 with AI off and every paid key absent. |
| Market context does not affect 1.0 options, pending the owner question. | Limit automated market analysis before LEGAL. |
| Keep other terms equal across options. | Isolate price and credit trade-offs without inventing strategy. |
| Start Allegheny, keep Parcel Points primary until Socrata has repeated anonymous access evidence, prepare Mecklenburg offline. | Conflicting network access is not enough to activate a primary source. |
| Include Allegheny townhouses and rowhouses, Maryland R end and center units, and U studios in the type map. | Common housing types must not disappear from comparable-sale coverage. |
| Send process questions to the agent and rights questions to the attorney; OFFER Ask copy stays plain text in 1.0. | Match ROOM routing without inventing an OFFER composer context. |
| Stage validated generated files into an archive-based deploy directory before upload. | Git archives omit the untracked county artifacts. |
| Allegheny offline fallback uses the same contract as NC. | Preserve shared limits, manifests and measured-size activation. |
| Accept only Maryland conveyance code 1 and Allegheny sale code 0. | Multi-account totals and other invalid transactions are not single-home prices. |
| Reuse PROP, COST, RULES and DOCS interfaces. | Fetching, arithmetic, state norms and AI controls each retain one owner. |
| ATTOM stays disabled, even with a key. | Production rights and Premium comps require a paid agreement. |
| Use a household-supplied dated interest rate, with no market-rate fallback. | An advertised average is neither this loan nor a rate lock. |
| Buyer alone opts in, shares and fills; partners edit and generate. | Preserve CORE offer authority. |
| Share named-agent snapshots; fill existing request notes. | Preserve offer readers and mail without new offer columns. |
| Gate comps and options on per-state clearance by default. | Earlier recorded-sale display remains an owner legal question. |
| Exclude Mecklenburg comps from agent snapshots pending source-rights review. | County metadata disclaims support for secondary distribution. |
| Bundle prepared data outside Git. | No new host, account or recurring spend. |

**Current code:** `offer_intents` stores price, four contingency booleans, other contingency text and a note. `lib/offers/transition.ts` owns transitions, mail and the one-open-request rule. `lib/offers/read.ts` hides drafts from agents and offers from family. Acknowledgement is receipt, not a contract. Saved homes have listing fields but no price history or field-specific read dates.

CORE RLT-34 owns commands, lock order and `originOfferIntentId`; RULES RLT-37 owns public ingestion and reservations. [DEAL](deal-timeline.md) owns signed contracts and dates; [DOCS](documents.md) owns documents and its AI reader. Private OFFER inputs never enter public ingestion or `RuleAI`.

## Entry, opt-in and wording

After clearance, show **Offer options** beside the existing request on home detail to the buyer and partners. It is off for every new and existing search. Only the buyer can enable it, with an unchecked acknowledgement and **Turn on Offer options**:

> Offer options compare planning ranges using your figures and available public records. They do not tell you what to offer or predict acceptance. AI explanations are optional and can make mistakes. This is not legal advice. Only you and your partners see options unless you choose Share with agent. Choosing an option fills a draft; nothing is sent.

Record server actor, time and notice version per search; material notice changes require acknowledgement again. **One household switch** turns generation, AI, sharing and draft fill off together. Saved household results remain readable as **Offer options are off · Saved result from <date>**; snapshots remain until revoked, subject to legal availability. Disclose this on opt-out. AI also requires its explicit action and server flags. Ordinary requests remain available; no paid-tier gate.

Every result, estimate, subtotal, gap and shared snapshot, including deterministic content, visibly shows:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

Labels: **Offer options**, **Planning range**, **Trade-offs**, **Calculated without AI**, and optionally **AI explanation · Independently checked**. Never recommendation, best offer, fair value, acceptance odds or **you should offer**. No preferred option. Process questions say **Ask your agent**; questions about rights say **Ask your attorney**, matching [ROOM](deal-room.md#ask-your-agent-and-ask-your-attorney). OFFER's Ask copy is plain text in 1.0, not a ROOM composer context; ROOM defines only Step, Clause and Estimate contexts. Without an agent: **Review with an agent or attorney before you submit.**

Show evidence, inputs, options, then shares. Every fact retains source and as-of date; retrieval or entry time never replaces vintage. Missing dates say **As-of date: Not on file**. Copy: `lib/copy/offer-options.ts`. Use existing tokens, labeled fields, semantic lists, text statuses and 44px controls. Support keyboard focus, announced errors, preserved input, 320px width, 200% zoom and loading, empty, partial, stale, off and unavailable states.

## Comps: sources and precision (RLT-66)

Provider pages and metadata were checked **2026-11-12**. Recheck terms and mappings in implementation. A blocked source stays unavailable; do not bypass challenges, substitute hosts or create accounts.

| Coverage and source | Access and actual contents | Cadence, terms and dates |
| --- | --- | --- |
| **Allegheny, PA:** [WPRDC sales](https://data.wprdc.org/dataset/real-estate-sales) | CKAN resource `5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1`: parcel ID, situs, unit, sale and recording dates, price, deed reference and validity. Sales start **2012**. | Daily; CC0 and WPRDC as-is terms. Modified **2026-11-12**, not a completeness-through date. |
| **Allegheny attributes:** [assessments](https://data.wprdc.org/dataset/property-assessments), [centroids](https://data.wprdc.org/dataset/parcel-centroids-in-allegheny-county-with-geographic-identifiers) | Join assessment `PARID` to sales, centroid `PIN` to parcel. Assessment resource `65855e14-549e-4992-b5be-d629afc676fa`; centroid resource `3fab7152-3f11-4788-8372-4c33f86ea813`. Select situs, unit, type, living area, year built, `ASOFDATE`, `LAT` and `LONG`. | CC0 and WPRDC terms. Assessments change daily, publish monthly; modified **2026-11-07**. Centroids nominally once or twice yearly, **March 2025** file, modified **2025-03-07**, NAD83. Missing joins are gaps. |
| **Maryland disabled candidate:** [Socrata transfers](https://opendata.maryland.gov/Business-and-Economy/Maryland-Real-Property-Assessments-Hidden-Property/ed4q-f8tm), [schema](https://opendata.maryland.gov/api/views/ed4q-f8tm.json), [endpoint](https://opendata.maryland.gov/resource/ed4q-f8tm.json) | Account, situs, point, type, structure area and **three transfer segments** with conveyance, date and consideration. Select allowed fields only; **never request or read `grantor_name` fields**. Flatten segments with account and segment IDs. | Public Domain; monthly; updated **2026-11-06**. Latest reviewed transfer **2026-11-01**. Socrata ed4q-f8tm answered anonymous queries on 2026-11-12 from one network and returned 403 from another. 66a records repeated anonymous access evidence (dates, status codes, no token) in the source manifest before registering it as primary. Until then Parcel Points is primary and Socrata is disabled. A Socrata 403 never blocks Parcel Points. |
| **Maryland primary until Socrata activation:** [Parcel Points](https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0), [terms](https://www.arcgis.com/sharing/rest/content/items/042c633a05df48fa8561f245fccdd750?f=json) | Select `ACCTID`, situs and unit, `CONVEY1`, `TRADATE`, `CONSIDR1`, `LU`, `STRUBLDG`, `SQFTSTRC`, `YEARBLT`, `MDPVDATE`, `SDATDATE` and point. Latest transfer per account; reviewed sales through **2026-08-03**. | Distribution permitted with State attribution and metadata, as-is. Preserve **record-level** `MDPVDATE` and `SDATDATE`, not one service edition. Catalog modified **2026-06-24**. [August 2025 methodology](https://planning.maryland.gov/MSDC/Documents/Sale_Data/SalesMethodology_CY2024.pdf) describes monthly upstream SDAT files, not guaranteed service updates. |
| **Other Maryland access evaluated** | [Rolling-sales catalog](https://www.arcgis.com/sharing/rest/content/items/1de3b1a6cffb4d168920e5beee884435?f=json) points to **Service not found**. [SDAT search](https://sdat.dat.maryland.gov/RealProperty/Pages/default.aspx) prohibits automation. | No scraper or rolling-service fallback. Separate search and account notices do not make the anonymous Socrata asset account-only. |
| **Mecklenburg, NC:** [catalog](https://maps.mecklenburgcountync.gov/openmapping/data.html), [CAMA](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcels_with_CAMA_Data.html), [ownership dictionary](https://maps.mecklenburgcountync.gov/opendata/metadata/Tax_Parcel_Ownership_Data.html) | Download historical sales; join downloaded CAMA and parcel locations by exact ID. Keep dates, stamp-derived prices, deed, validity, type and heated area. Drop party fields immediately. | Sales extract **2026-10-29**, ownership **2026-10-30**, CAMA metadata **2024-06-05**; generally weekday updates with recording lag. [Policy](https://maps.mecklenburgcountync.gov/openmapping/index.html) allows downloaded commercial reuse with attribution, prohibits commercial reliance on live APIs. Both dictionaries disclaim support for secondary distribution: counsel must resolve this; no Mecklenburg comps in shares meanwhile. |

### Source maps and missing coverage

Put reviewed source mappings in `data/property-facts/sales/sources.json`; state and county identifiers are data, never code branches. Initial mappings:

| Source | Eligible sale and property type | Area decision |
| --- | --- | --- |
| Allegheny | `SALECODE="0"`, **VALID SALE**, only. `USECODE` 010 single-family; 020 two-unit; 030 three-unit; 040 four-unit; 050 condominium; **060 TOWNHOUSE and 070 ROWHOUSE both map to townhouse**. Match identical canonical types. | Positive `FINISHEDLIVINGAREA` counts as finished living square feet, per [dictionary](https://data.wprdc.org/dataset/2b3df818-601e-4f06-b150-643557229491/resource/c665470c-ee72-4f0d-b772-4f09c2145f2a/download/data-dictionary-open-data.csv). Require one assessment per parcel. |
| Maryland, both adapters | Conveyance **1 only**; exclude 2 (vacant land), 3 (**Multiple Accounts Arm's-Length**), 4 and unknown. Land use R with dwelling 0001, 0004 or 0005 maps to single-family; **R or TH with 0002 (End Unit) or 0003 (Center Unit) maps to townhouse**; U with 0007, 0008, 0009 or **0011 (Studio)** maps to condominium. Parse codes from labeled Socrata or raw Parcel Points values. | `SQFTSTRC` is structure area, not proven equivalent to listing living area. Compare only subjects and candidates using that SDAT measure; label **Structure area from SDAT**. Otherwise show a size-comparability gap. |
| Mecklenburg | Initial type: single-family, requiring explicit county `bldgtype` and `resunits=1`. RLT-66b pins literal type and validity codes from downloaded dictionaries before activation. Until then the accepted-code set is empty: `no_dataset`. | Positive `heatedarea` counts as heated living square feet. Require this basis on both sides; never substitute `totalarea` or combine buildings. |

Allegheny excludes observed codes `0X,1,2,3,4,5,6,8,9,13,14,16,19,21,27,28,29,32,33,34,35,36,37,50,99,AA,BK,DT,GV,H,N,ND,PA,PV,PX,S,U,UR,UX,V,VB,VH,X,XX,YY,Z`, null and future unknowns. Maryland follows SDAT's [manual, 045-030-011](https://dat.maryland.gov/Pages/Procedures.aspx?cat=045). Multi-parcel deduplication is a second guard after code filtering.

[NC G.S. 105-228.30(a)](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_105/GS_105-228.30.pdf), checked **2026-11-12**, charges $1 per $500 **or fraction**. Put `considerationCentsPerStampDollar=50000`, derivation kind, citation and effective basis in the **county mapping data**. The generic precision adapter uses it; COST still owns tax calculations.

For whole-dollar state stamps `T>0`, cents are `[unit*(T-1)+1, unit*T]`. Mecklenburg's `saleprice=500*T` is the upper endpoint, **not exact**. If `amtstamps` is absent, recover T only from a positive price divisible by the documented unit. Conflicting fields, local taxes, exemptions, partial interests or multiple parcels exclude the price. Show **Consideration inferred from excise stamps** and its range. Independently documented consideration may be exact. Unknown derivation says **Exact consideration: Not on file** and excludes numeric comparison.

[NC OneMap](https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1), checked **2026-11-12**, has dates but no price or stamp field. Philadelphia OPA sales and NC counties outside Mecklenburg were **not evaluated**. Those and other uncovered homes show **Comparable sales: Not on file · Ask your agent for recent comparable sales, or your county recorder for recorded transfers**. No statewide scraper or unverified non-disclosure-state count. Missing comps never prevent cleared deterministic options.

### Subject matching, selection and display

Resolve the subject from parcel inventory independently of sales: Allegheny assessments, selected Maryland inventory or NC's prepared index. Trim, uppercase, collapse whitespace and normalize suffixes with pinned [USPS Publication 28 C1](https://pe.usps.com/text/pub28/28apc_002.htm), checked **2026-11-12**. No fuzzy matching. Allegheny's assessment address is `PROPERTYHOUSENUM`, optional `PROPERTYFRACTION`, space, `PROPERTYADDRESS` (street including direction and suffix), then separate unit. Assemble sales' split fields into that tuple.

Keep APT, UNIT and # units distinct. Match ZIP5, or city and resolved state if absent. Require a unique parcel or account and unit. Ambiguity, missing multi-unit identification or split parcels show **Property record match: Not on file · Confirm the address and parcel with your county assessor or agent**. Exclude the subject and unresolved same-situs candidates. No nearest-parcel, people lookup, Regrid dependency or second geocoder.

Selection rules are product filters, not appraisal standards:

1. Require CORE's point, supported subject type and comparable area, sourced and dated. Same type, positive single-property market sales: **1 mile**, **180 days counted back from generation date**, **80–120%** area. Include endpoints; exclude future sales. Use property zone, or labeled UTC if unknown.
2. Fewer than three expands once to **3 miles**, **365 days before the same generation date**, **70–130%** area. Retain initial matches, label expanded ones. No coverage-boundary crossing or shifting the window to an old extract.
3. Deduplicate parcel, unit, sale date and deed. Exclude repeated multi-parcel totals without individual allocations and conflicting amounts. Keep the latest eligible sale per parcel. Rank initial matches, distance, area difference, newest sale, source key. Show **10** maximum.
4. Each comp shows situs and unit or parcel ID, exact price or interval, **sale date**, distance to 0.1 mile, type, area, differences, source link, vintage and checked date. Beside each source show **Data through <date>**, or **Data through: Not on file**. A returned maximum is **Latest sale returned**, never proof of completeness. Preserve Maryland record editions. No client coordinates or adjusted values.

Show **Recorded sales selected by distance, date, type and size. Condition, concessions and contract terms may differ; confirm with your agent.** Under three: **Limited comparable sales on file**. Complete empty: **No comparable sales returned within these filters · Ask your agent**. Disabled, truncated or unavailable means Not on file. Recording date alone is not a dated comp. Prior same-context success keeps original dates and PROP's warning, never fresh-evidence status.

### PROP integration and prepared files

Extend PROP's strict DTO and source registration with `sales.comparables`. Reuse `property_fact_sources`, `sourceInputKey`, `ensureHomeFacts`, `boundedFetch`, `ChainBudget` and prepared-data injection. Keys hash address, subject identity, area basis, type, mapping and dataset versions. Identity changes invalidate cache. Cleared public sales retain PROP home visibility, including family; private inputs and option results never enter that DTO.

Allegheny: fixed CKAN templates resolve the subject, query **sales joined to centroids first**, then assessments for **at most 101 candidate parcel IDs**. No three-table join or party columns. Apply bounding box and 365-day filters upstream, exact distance and area locally. Deterministic ordering and the 101st-row sentinel identify incomplete coverage; never claim a complete nearest set or no sales from truncation.

The review's cold three-table join took **4.8 seconds**. **66a measures the staged cold path before activation**, including subject lookup, and records timings and bytes. It must fit PROP's **3-second source deadline**. Otherwise leave live queries unavailable and use **the same offline preparation contract as NC below**, including its caps, manifest, staging and measured-size activation; never raise the deadline or add a fetch chain. Test the **24-hour timeout cooldown**.

Maryland: **Parcel Points is primary and Socrata is disabled until 66a records repeated anonymous access evidence (dates, status codes, no token) in the source manifest before primary registration**. The 2026-11-12 observations differ by network; a Socrata 403 never blocks Parcel Points. Once activated, Socrata flattens all three transfer segments from selected inventory and nearby-transfer queries; add a strict bounded array response kind inside PROP. Parcel Points uses selected `outFields`, `outSR=4326`, remaining independently available with its own source identity, vintage, cooldown and existing chain budget. Never merge editions or create another client.

Keep PROP's **1 MiB per-source aggregate**, two concurrent requests, 24-second chain, 30-second lease, 24-hour failure cooldown and 429 rules. No retries. Successful comps TTL: **24 hours**. Existing add, edit and detail continuations load facts; generation, list reads and polling add no fetch. Recheck address, type, area, dataset, authority and attempt before writes. Disabled sources expose no cached values; no locks span HTTP.

**Shared NC and Allegheny offline contract:** `scripts/property-facts/prepare-sales.ts`, using PROP's offline contract. Allegheny preparation uses the registered WPRDC sales, centroids and assessments with the same selection and privacy rules; it has no independent limits or activation shortcut. Permitted downloads only; one in flight, one-second spacing, 30-second metadata and 10-minute file deadlines, one transient retry, stop on 429 or schema change. Never download in requests, builds, CI or deployment. Whitelist immediately, enforce unique joins, reject uncertain allocations and delete raw archives.

**Files:** track `data/property-facts/sales/sources.json` and small fixtures. Ignore generated `data/property-facts/sales/generated/<countyFips>.json` and manifest. Retain only residential sales within **365 days of preparation**, situs, unit, parcel ID, point, type, comparable area, sale date, price interval and deed reference. A separate full-parcel subject index holds address-tuple hashes and identities, without party data; collisions stay ambiguous.

Prepare locally before a manual build. **66b adds the deploy-preparation step `scripts/property-facts/stage-sales.ts --deploy-dir <deployDir>`**: after extracting `git archive <sha>` and before build or CLI upload, copy the validated `data/property-facts/sales/generated/` directory, including county files, subject indexes and manifests, from the preparation checkout into the same path in the deploy directory. Verify hashes, age and caps against the manifest there; copy no raw downloads. Git tracking is not the upload rule: ensure [Vercel ignore rules](https://vercel.com/docs/deployments/vercel-ignore) do not exclude these staged artifacts, checked **2026-11-12**. Read files server-side with `fs`; use narrow `outputFileTracingIncludes` for home detail, add and edit hosts under installed Next **16.4.6** `output.md`. Check local and **deployed function traces** against the staged manifest for every required file, and absence from browser chunks, before activating NC or offline Allegheny comps. Missing files remain `no_dataset`. Existing function storage is the **$0 incremental-service home**: no new host or account, no weekly multi-MiB Git commits.

Manifest: URLs, terms, attribution, source-through and extract dates, checked and retrieved times, hashes, parser and schema versions, mappings, exclusion counts, **measured compressed and uncompressed sizes**. Combined county files cap at **32 MiB**, all counties **64 MiB**, selected DTO **32 KiB**. Shard local reads by address hash and spatial tile if needed; oversized files stay disabled. Initial county `37119`; offline Allegheny uses `42003` if the cold-path proof requires that fallback. **Mecklenburg reduced size: Not on file** because bulk access failed here. 66b must supply actual measurements and type and validity evidence before activation; fixture sizes do not qualify. Prepare weekly, show Update due after seven days, exclude files older than 30 days from new results. New hashes invalidate cache.

**Fair housing, Principle 10:** no people or neighborhood traits. PROP's positive schemas and recursive guard reject party identity and contact aliases. Drop names, personal addresses, ownership, occupancy, homestead, mortgages, demographics, protected classes, school ratings, crime and desirability before persistence or AI. Property situs, publishers, typed seller-credit terms and authorization roles are allowed. No raw deeds or responses.

### ATTOM decision

Checked **2026-11-12**: [ATTOM pricing](https://www.attomdata.com/solutions/delivery/property-data-api/pricing/) starts Basic at **$500 monthly**; Premium comps needs a quote. [Trial](https://www.attomdata.com/solutions/delivery/property-data-api/) is 30 days, no permanent free production tier. [Terms V07052018](https://api.developer.attomdata.com/legal) permit internal evaluation only, restrict publication and database building, cap caching at 24 hours and require destruction on termination.

**Disabled even with a key**; no trial, call, AVM or fallback. Later activation requires written coverage and recorded-price accuracy plus display, snapshot, AI, storage and deletion rights. Nonpublic prices may still be missing. Published floor **$6,000 yearly**, Premium possibly higher: owner question.

## Listing context and planning inputs

| Input | Provenance, freshness and gaps |
| --- | --- |
| Saved price | `homes.price_cents`, saved listing or household price only with proven provenance. RLT-32 receipts help; absent `user` proves no origin. No field-specific date today: **As-of date: Not on file**. Save time is not vintage. |
| Price history | Current listing extraction has no historical events: **Price history: Not on file · Open the listing or ask your agent**. No automatic re-read or inferred cuts. |
| Days on market | Saved `days_on_market`, from listing `cumulativeDaysOnMarket`, `daysOnMarket` or edit. No refresh or read timestamp: **Saved days on market · As-of date: Not on file · Ask your agent for current listing history**. Never increment it with elapsed time. |
| Proposed terms | Household low and high price, requested credit, **total** earnest, closing window and state fees and periods. No default percentage, price or closing date. |
| Budget | Optional price, remaining-funds and monthly planning ceilings, not verified assets or affordability. No income, bank balance, composition, credit or underwriting data. |
| Financing and down payment | PLAN financing and COST-selected dollars or basis points, with provenance and context. Cash uses full price. Unknown is not a loan minimum. |
| Seller-credit applicability | Professionally reported `offers` evidence: permitted COST treatment, **cap in cents or basis points with named base**, eligible COST category IDs, source, date and PLAN confirmation metadata. Reuse COST cap arithmetic; missing evidence leaves credit effect unresolved. |
| Payment | Dated household or lender **interest rate**, product and term; optional dated annual tax and insurance ranges, monthly mortgage insurance and HOA. No rate feed or APR default. |
| Contingencies and state terms | Explicit Include, Do not include, Not applicable or Not on file. RULES supplies cited eligible norms, status, timing, refund and credit treatment. No form or waiver defaults. |

Use PLAN RLT-44's sourced envelopes, revision and actor checks. Cap OFFER at **8 KiB per home** and **16 KiB total**, including retained contexts and opt-in metadata. Check serialized UTF-8 sizes atomically in order: COST **32 KiB per home**, COST **64 KiB total**, OFFER **8 KiB per home**, OFFER **16 KiB total**, PLAN **128 KiB**. Keep COST's error copy. OFFER errors: **Too much offer planning data for this home. Clear unused offer inputs before saving more**; **Too much saved offer planning data. Clear offer inputs for another home before saving more**. Name holding homes and Clear actions. Partners may edit inputs, but only buyers may patch opt-in or notice metadata.

Price: 1–10,000,000,000 cents; other money: 0 to that cap, ordered. Rate: integer millionths of one percent, 0–100%; term: 1–600 months. Closing window: ordered valid dates, no earlier than generation date, at most 90 days, property zone or labeled UTC. Zero is known.

RULES data supplies generic fees, including NC due diligence, without state code. Unknown process details: **Not on file · Ask your agent**. No pack: **State-specific terms: Not on file · Ask your agent**; national options still work. Questions about rights say **Ask your attorney**. No rights interpretation or members-only form text.

## Building two options (RLT-67)

### Construction and exact copy

Ranges are inclusive cents or dates, or categorical elections, not confidence intervals or values. Equal endpoints say **One entered figure** or **One entered date**. Missing price, credit, earnest or closing ranges: **Complete the planning ranges to compare two options**. Price or credit must vary; otherwise **These terms describe one scenario. Widen a planning range to compare two options**. Other unknowns retain **Options with information not on file**.

Use integer `Pmid=floor((Plo+Phi)/2)`, `Kmid=floor((Klo+Khi)/2)`. Option 1: `[Plo,Pmid]`, `[Klo,Kmid]`; option 2: `[Pmid,Phi]`, `[Kmid,Khi]`. Midpoint overlap is intentional. Exact copy:

| Entered variation | Option 1 title and reasoning | Option 2 title and reasoning |
| --- | --- | --- |
| Both price and credit vary | **Lower price range** — **This uses the lower part of your price and credit ranges. Compare the loan amount and funds required below.** | **Higher credit range** — **This pairs the higher part of your price range with the higher part of your requested credit range. A seller may decline a credit; your lender must confirm what can be used.** |
| Only price varies | **Lower price range** — **This uses the lower part of your price range with the same requested seller credit. Compare the loan amount and funds required below.** | **Higher price range** — **This uses the higher part of your price range with the same requested seller credit. Compare the loan amount and funds required below.** |
| Only credit varies | **Lower credit range** — **This uses the same price with the lower part of your requested credit range. A seller may decline a credit; your lender must confirm what can be used.** | **Higher credit range** — **This uses the same price with the higher part of your requested credit range. A seller may decline a credit; your lender must confirm what can be used.** |

Every card shows **earnest, contingency elections, closing window, state fees and periods** unchanged. Explain **These terms are the same in both options so you can compare price and credit without changing the other terms.** No third option. Link reasoning to actual inputs and outputs.

**1.0 default:** comps, days on market and price history are separate context, never builder, calculation or AI inputs. This defers the vision's market-context scope pending the owner question and LEGAL. Incidental comp refreshes do not invalidate option hashes.

Generate explicitly, without fetching. Hash home, address, used facts, intake and COST revisions, rules, evidence and status, calculation version and as-of date. Reauthorize and compare before commit: **Inputs changed · Review and generate again**. Saved results keep original warnings and dates; stale results cannot be shared or fill drafts. No silent recomputation.

### COST effects and extrema

Add a **hypothetical adapter to COST RLT-48's pure estimator**. Pass immutable COST inputs plus proposed price, credit, deposit, fees and closing event. Preserve lines, provenance, allocations, quote and LE precedence, rounding, treatment and completeness. Write no confirmed facts, actual dates, paid deposits or PLAN values.

Household explicitly selects any proposed consideration as declared taxable base and a matching **planned** closing event. No automatic mapping. Reconfirm quote and LE applicability or retain Needs confirmation. Requested credit reduces eligible costs once, within professionally reported treatment and cap. Unknown evidence: **Requested credit effect: Not on file · Ask your lender and title company**, with **Before requested credit** subtotal.

Show **Funds before closing**, **Estimated funds at settlement if proposed deposits have been paid**, and **Total remaining funds through closing**. Proposed total deposits include paid money; subtract paid amounts and reject a smaller proposed total. Confirmed price-credit fees reduce settlement once, never also a charge or loan reduction. Unknown timing or treatment is a gap. Preserve COST's negative-result review.

Return extrema and input tuples. Evaluate price, credit, deposit and fee endpoints; RULES band thresholds and adjacent cents; window endpoints; effective boundary dates and adjacent days. **Never enumerate every day.** Add a proof registry over existing formula kinds: `fixed`, nonnegative `rate`, `perUnit` and marginal `brackets` declare monotone dimensions; split `whole_base` at band edges. Include COST cap intersections and correlated bases. Unproved compositions, unsupported formulas or unenumerable rounding boundaries remain unresolved; never assume endpoint extrema.

Cap the **whole generation, both options and baseline**, at **4,096 distinct COST evaluations**, reusing duplicates. Exceedance asks for narrower ranges. Unresolved slices show **Known costs subtotal range · Some costs are not on file**, never a complete upper bound.

Compare against COST's confirmed planning estimate under identical assumptions: **Change from your current planning estimate**, interval `[optionLow-baselineHigh,optionHigh-baselineLow]`, not guaranteed savings. No baseline: **Comparison: Not on file · Confirm a planning estimate with your lender or title company**. Incomplete sides compare common components only: **Change in known components**. Ceiling labels: **Above your entered planning ceiling**, **Range crosses your entered ceiling**, **Within your entered ceiling for known components only**. Funds means remaining through closing; never affordable or qualified.

### Monthly payment

Rate label: **<rate>% · <household assumption or lender source> · As of <date> · Not a rate-lock or loan offer**. Missing rate, source, date or term: **Monthly payment: Not on file · Ask your lender for current loan terms**. Interest rate is not APR ([CFPB](https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-a-mortgage-interest-rate-and-an-apr-en-135/), reviewed **2026-08-28**, checked **2026-11-12**).

Fixed fully amortizing: `L=price-COST-selected down payment`, `r=annual fraction/12`, `n` months; P&I `L*r/(1-(1+r)^(-n))`, or `L/n` at zero. Use **exact BigInt rationals**: rate integer `q`, `d=1200000000`, `a=(d+q)^n`, `b=d^n`; payment cents `L*q*a/(d*(a-b))`. Integer exponentiation and division; final remainder rounds **half-up to cents**, including the zero-rate branch. No intermediate rounding or floating-point powers. Reject invalid principal; zero principal gives zero.

Other products, financed fees, ARM or balloon require dated applicable lender payments. Never simulate these as fixed loans. Credit and earnest never reduce principal; no invented buydown.

Show P&I, annual tax and insurance divided by 12, then monthly mortgage insurance and HOA; cents half-up. Missing extras: **Known monthly housing costs subtotal**. Never add disclosed totals to components. PROP taxes are not reassessed estimates. Cash removes borrowing-only costs. Retain COST applicability and [CFPB LE](https://www.consumerfinance.gov/owning-a-home/loan-estimate/) and [CD](https://www.consumerfinance.gov/owning-a-home/closing-disclosure/) distinctions, checked **2026-11-12**.

### Optional AI and its allowance

**Explain these trade-offs with AI** previews provider, minimal terms, cited state norms and calculated outputs: **Send these figures to <provider> for an optional explanation. Your budget, cash ceiling and household notes are not sent.** Exclude Documents, identity, address, point, raw intake, quotes, HTML, comps and history. Missing rights, setup or allowance: **AI explanation is off · These options were calculated without AI**.

RLT-67 extracts **`runPrivateAIUnit(...)` in `lib/ai/private-runner.ts`** beneath DOCS RLT-62's **`readDocumentWithAI(actor, searchId, purpose, inputs, outputSchema, options, deps)`**, without changing its contract. DOCS and DEAL keep Document guards. OFFER registers `offer_explanation`, static schema and sanitized input hashes. The runner owns transport, reservations, privacy, leases, checking and publication fences. No fake Documents or separate client.

RLT-28 env schema gains **`OFFER_AI_ENABLED`**, **`OFFER_AI_RETENTION_VERIFIED`** and **`OFFER_OPTIONS_ENABLED`**, strict booleans default false in build and runtime. AI requires both AI flags, approved RULES route and key, clearance, opt-in, explicit consent and reservation. DOCS flags never enable OFFER.

Output: three plain-text bullets per option maximum, 300 characters each, referencing pinned input, result or source IDs. Validate then independently check. Reject changed numbers, rankings, new facts, rights advice, confidence or imperatives. **Fair housing test rejects people, protected classes and neighborhood traits.** No source instructions, tools or URL following. Reauthorize each pass and publication. Failure leaves deterministic output; no automatic retry or fallback.

Reserve both passes in shared beta and production **`offer_options`**, initially **$0**, separate from DOCS and RULES buckets. One pair per result; uncertain billing holds reservation, explicit retry reserves again. Reuse DOCS deadlines, models, ceilings, route and no-retention controls. No training, prompt archive, embedding, feedback, cache or payload traces.

Checked **2026-11-12**: [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing): Sonnet 5.5 **$2 input, $10 output**, Opus 5.5 **$4 input, $20 output** per million tokens. **$0.277760** reserves a **Sonnet draft and Opus check**, 8k and 4k input respectively, 8,192 output each including thinking. Typical **$0.116**; 20 pairs **$2.32 typical or $5.56 ceilings**. [Gateway ZDR](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) needs eligible Pro, Enterprise or purchased credits; free credits alone lack eligibility. No key or clearance grants budget or privacy approval.

## Visibility and hand-off (RLT-68)

Authorize before computation and serialization. Use CORE's stored `realtor`-to-agent adapter.

| Viewer | Access |
| --- | --- |
| Buyer | Inputs and results; opt in or out, edit, generate, request AI, clear, share, revoke and fill a draft. |
| Partner | View, edit inputs, generate and request AI. **Only the buyer can opt in, fill a draft or share.** |
| Agent | Explicit snapshot in current accepted membership interval. Existing request access only; no drafts, live options or intake. |
| Other professionals | No role, Step or Document grant gives access. No other professional-share action in 1.0. |
| Family and friends | No private options, drafts, financial fields, IDs or counts; never shared. Gated public facts retain PROP visibility. |
| Anonymous, removed or wrong scope | CORE's unauthenticated or not-found response, without existence hints. |

### Share with agent

Buyer previews both cards, selects one or both named accepted search agents, confirms **Share this snapshot**. No preselected recipient, email entry, invite or listing-agent routing. Missing: **Agent: Not on file · Invite your agent to share options**; drafting still works.

Snapshot: address, generation and share dates, terms, reasoning, checked explanation, permitted comps with citations, costs, payment, assumptions, rate source and date, gaps and notices. **No Mecklenburg comps pending rights approval**; show **Recorded sales from Mecklenburg County are not included in this snapshot**. Omit ceilings, raw intake, explicit down payment, notes, Documents, quotes, locators and hashes. DOCS-derived figures need explicit preview confirmation of figure, source category and date, never document title or link. Otherwise **Not shared · Ask the household**, with incomplete totals. No upstream grants.

Preview copy: **This shares the terms, estimated costs, payment, rate and loan term shown here. These figures can reveal your estimated loan amount and down payment. Your planning ceilings, household notes and source documents are not included. Future edits will not update this snapshot.** Render the actual complete snapshot before confirmation; do not promise that financial assumptions stay private.

Bind recipient user, membership UUID and accepted-invite epoch. Every read checks current active agent role and epoch. Removal, reinvitation or role change never revives a share, including legacy membership restoration. New agents need new shares. Revoke blocks future reads: **A recipient may already have read or copied this snapshot**. Household reads and revokes while opted out, subject to clearance.

Agent label: **Shared offer options · Snapshot from <date>**; **Discuss these options with the household; this is not an offer request**. Link from Offers or home, guarding DTOs and counts. No choose, acknowledge or send. **No share mail, push, feed, journal or digest**: NOTIFY excludes options. Existing offer mail and metering remain.

### Fill the existing request

**Use this option in a draft** requires exact price, credit, total earnest, date, fees and periods within ranges, with no preselection. Out-of-range edits require regeneration or manual form. Each of four contingency booleans requires Include (true), Do not include (false), **Not applicable (false, label in note)**; unknown blocks fill. Missing state guidance requires **I will review the missing state-specific terms with my agent or attorney**.

Fill existing price and contingency fields plus an editable note block, exact marker lines **`[Realti offer option v1]`** and **`[/Realti offer option v1]`**. Include credit, earnest, fees, periods, closing date, Not applicable elections, generation date and **Planning terms to review with your agent; not a signed offer**. Cap block including markers **1,200 characters**, **10 extra fees or periods**, total note **2,000**, other contingency **500**. Overflow asks to shorten, never truncates.

**Replace draft terms** replaces one marked block in place or prepends if absent, preserving outside notes. Repeated fills never duplicate it. Multiple or unmatched markers: **Review the existing offer-option note block before replacing terms**, no write. Preview all text. No budget, costs, AI prose, down payment, private evidence or result capability; existing readers and mail carry the terms.

Selection fills a local preview. **Save draft** uses `applyOfferAction` create or update; Send is separate. No accepted agent: **Start a draft**, **Review with an agent or attorney before you submit**; Send waits for an agent.

No open request permits creation; a draft gets field comparison and **Replace draft terms**. Sent or acknowledged: **An offer request is already open for this home · Review it before starting another**. Withdrawn allows a new draft. Keep the partial unique index.

Only `createDraft` takes `pg_advisory_xact_lock(hashtext('offer-open'), hashtext(homeId))` today. RLT-68 adds that same lock to **update, delete and send**, including manual callers. Lock order: home advisory, Plan if needed, then offer row. Compare required expected draft ID, status and terms hash for option fill. Changed, deleted or sent draft: **`offer_draft_stale`**, **This offer request changed. Reload before saving**, atomic and without mail. Never take home lock after Plan.

Regeneration, opt-out and revocation never rewrite ordinary drafts. No status, recipient, date or Deal change. `originOfferIntentId` is provenance; DEAL alone starts the signed-contract timeline.

## Shipping gate and counsel packet

**RLT-18, LEGAL in P3, gates all production output**, deterministic and AI alike, including result reads, snapshots and draft fill. This spec decides no legality or disclaimer exception. Plumbing may land disabled.

66a lands server **`offerOptionsAvailability(context)`**, empty **`data/offer-options/legal-clearances.json`**, and RLT-28 env **`OFFER_OPTIONS_ENABLED=false`**. **Comps panel and sales DTO reader call this function with `capability="recorded_sales"`** after PROP authorization. Other capabilities: `options`, `agent_snapshot`, `draft_fill`. The one global switch guards all; AI has additional flags. Household opt-in gates private mutations, not public facts. No direct-action, polling or cache bypass.

Clearance schema: `{schemaVersion:1,clearances:[]}`. Strict rows: unique `stateCode`, `status:"cleared"|"withdrawn"`, `legalIssue:"RLT-18"`, counsel memo reference, ISO `reviewedOn`, capability list, **`behaviorVersion:1`**, approved source-mapping hashes, notice and snapshot-copy versions, enforced restriction IDs. Keep counsel text private. **Compatible** means completed RLT-18 review, cleared status, exact current behavior and copy versions, approved source hash for recorded sales, requested capability and known enforced restrictions. Unknowns fail closed. Changed behavior, copy or source needs renewed clearance; no state branches.

Pending the owner's comps question, **recorded_sales requires the same completed per-state review as options**. Unavailable entry: **Offer options are not available yet · You can still prepare an offer request with your agent**. Sales row: **Comparable sales: Not on file · Ask your agent**, no cached DTO. Withdrawal blocks prior results and snapshots; existing ordinary requests retain their guards. Beta requires real clearance; synthetic fixtures only in CI's guarded nondeployed mode. Keys, RULES status and opt-in cannot bypass it.

Counsel questions, based on primary law checked **2026-11-12**:

| Authority | Questions for LEGAL |
| --- | --- |
| [PA §201, 63 P.S. §455.201](https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1980/0/0009..HTM#19800009u201s), including (vi) | Review plain recorded sales alone, separately from selected comps and individual price, credit or payment options. Is either brokerage, CMA, BPO or valuation? Does professional-tier revenue constitute consideration? What licensing, supervision or behavior changes are required? |
| [MD BOP §17-101(l), page 2](https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-101.pdf) | Does assistance obtaining property for consideration cover the behavior and revenue model? Review comps alone separately. Do arithmetic, AI and agent hand-off change the result? |
| [NC G.S. 93A-2(a),(c)](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_93A/GS_93A-2.pdf) | Is each capability buying or negotiating for others for consideration? Does an exception actually apply, or is licensed supervision required? Review comps and options separately. |
| [12 U.S.C. §5481(6),(15)(A)(viii)](https://uscode.house.gov/us/usc/119-124/t12/s5481/), [§5517(b)](https://uscode.house.gov/us/usc/119-124/t12/s5517/), through **2026-10-15** | Are individual comparisons covered financial advisory services beyond general publication? Would licensed brokerage qualify under §5517(b), given its financing limitations and exceptions? |
| Advice, fair housing and source rights | Does explaining contingencies, fees, periods or refunds advise on rights? Approve notices and hand-off. Resolve Mecklenburg downloaded reuse against both secondary-distribution disclaimers for household display, bundles and agent shares before enabling those uses. |

The [2025-05-16 Zillow report](https://www.realestatenews.com/2025/05/16/zillow-soft-launches-offer-strategies-feature-on-listings) is reported precedent for price strategies and partner-agent connections, not legal authority. Realti adds no odds or agent routing.

## Data, commands and deletion

Reuse PLAN intake, PROP, RULES evidence, offer rows and events, and DOCS jobs and usage. Buyer opt-in lives in optional **`plans.facts.intake.offerOptions`** through PLAN's writer, counted in OFFER's cap; absence is off. Results and snapshots are distinct from offers and Documents, so require new tables.

| New table | Minimum invariant |
| --- | --- |
| `offer_option_results`, RLT-67 | Home primary key; cascading home and Plan FKs; address, input and config hashes; schema and behavior versions; generation time; nullable actor SET NULL. One current JSON **64 KiB maximum**, two options, bounded outputs, extrema tuples, sources, dates, gaps, reasoning and optional checked explanation and job. No raw inputs or prompts; explicit compare-and-swap replacement only. |
| `offer_option_shares`, `offer_option_share_recipients`, RLT-68 | Share UUID; cascading home and Plan; mutation UUID unique per Plan; immutable snapshot **64 KiB maximum**, schema, result hash, times, nullable buyer SET NULL. Recipient key share and user; user FK cascades; membership UUID, epoch and grant and revocation times. No membership FK that breaks legacy restoration. |

UUIDs, UTC times, indexed FKs, checked text, strict JSON; no legacy role changes. Follow CORE lock order, recheck scope and revisions, then result and share rows in stable order. Compute outside locks; compare hashes on commit. Share retries return the same snapshot. No HTTP under locks.

GET, prefetch and polling never provision Plan, write results or call AI. Actions authorize, ensure Plan and revalidate. Dynamic components and request-local React cache only. No shared financial or auth cache, handler, scheduler or `after()` generation. Follow installed Next **16.4.6** guides; retain PROP's 90-second host and bounded continuation.

Clear removes this home's OFFER inputs and result; disclose that COST, Deal facts, ordinary drafts and shares remain, with separate revoke controls. Home and Plan deletion cascade. Address changes mask results; shares say **Earlier property address snapshot** and cannot fill drafts. TRUST owns retention and export promises. Logs: opaque IDs, static codes, counts, durations only. No money, address, URL, hash, prompt or source payload in logs or PLAN and NOTIFY feeds.

## Verification and PR plan

Each first failing test names **`docs/specs/offer-options.md`** in its suite. Use Vitest, PGlite, fake clocks and sources; guarded Playwright and axe for UI; separate connections to disposable local Postgres for races. No live database or providers. Only RLT-66 splits because offline preparation needs separate source-rights and quality review.

| PR and dependencies | Changes | First failing test | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-66a.** PROP **RLT-54**, CORE **RLT-35**, RULES **RLT-36**, **RLT-104**, **RLT-37**. | Availability, empty clearance and RLT-28 global flag first; PROP sales DTO, subject matching, PA staged queries and cold proof, MD anonymous-access evidence and explicit activation, gaps, disabled ATTOM. | `tests/offer-options/comparable-sales.test.ts`: **“Maryland code 3 never becomes six single-home comps; eligible sales retain source and sale date.”** Six accounts, 2026-01-02, $950,000 each: exclude before dedupe. | No DDL; PROP JSONB. Review source rights and access; production remains gated. |
| **RLT-66b.** 66a and PROP **RLT-54** dataset injection; offline contract used by **RLT-50a** and **RLT-50b**, without their runtime dependencies. | County mapping, measured files, archive-deploy staging and deployed trace proof, NC and Allegheny offline contract, stamp intervals, rights exclusions. | `tests/offer-options/prepare-sales.test.ts`: **“Stamp-derived prices remain ranges and home requests never call county live services.”** | No DDL. Owner reviews actual manifest, rights and local preparation. Missing proof means `no_dataset`; no agent redistribution. |
| **RLT-67.** CORE **RLT-103**, **RLT-34**; PLAN **RLT-44**; COST **RLT-48**; RULES **RLT-36**, **RLT-104**, **RLT-37**; 66a availability. **No 66b or live-comps dependency.** AI only: DOCS **RLT-62**, RULES **RLT-38**. | Builder, COST adapter, extrema, payment, UI, shared runner extraction, OFFER AI flags and zero-default budget. | `tests/offer-options/options.test.ts`: **“AI off and absent paid keys still produce two cited options without advice.”** Gate: **“Flag and opt-in cannot bypass missing per-state clearance.”** | Result table; necessary nullable shared-job fields only. Owner OK and reviewed SQL apply; LEGAL gates release, AI money and privacy are separate. |
| **RLT-68.** CORE **RLT-34**, PLAN **RLT-44**, existing offers; **sharing and fill depend on RLT-67**. Opt-in plumbing may land sooner behind 66a's gate. | Notice, opt-in, snapshots, epochs, revocation, agent reader, note replacement and draft locks. | `tests/offer-options/handoff.test.ts`: **“Choosing an option fills a private draft and sends nothing.”** Also removed and re-invited agent denial. | Share tables; no offer DDL or role changes. Owner OK and SQL apply; accept snapshot privacy before release. |

Required additional coverage:

- **66a:** code allowlists; subject without sales; USPS suffixes and ambiguous units; source-specific type and area, including PA 060 and 070 and MD R 0002 and 0003 and U 0011; anonymous-access activation evidence and Socrata 403 independence; generation-date windows; data-through display; filter boundaries and 101st-row truncation; cold deadline and cooldown; disabled, 403 and 429 sources; address and lease races; people-field rejection and cached-comp gate denial.
- **66b:** stamp endpoints and contradictions; actual manifest sizes, hashes, age and caps; archive-deploy staging and deployed function trace inclusion, browser exclusion; shared Allegheny fallback limits; absent files and maps; Mecklenburg-share exclusion.
- **67:** identical-price and identical-credit copy; missing and zero inputs; no market-context influence; rational payment rounding and unsupported loans; credits and deposits once; formula proof, band and date boundaries, generation-wide cap; incomplete totals; stale inputs; role and clearance denial; Sonnet and Opus reservations, hash changes and check failure; **AI people, protected-class and neighborhood-trait rejection**; all three intake budgets and error precedence.
- **68:** buyer-only opt-in; create, update, delete and send races; `offer_draft_stale`; note markers, repeated replacement and overflow; Not applicable booleans; roles and agent epochs; financial inferability preview; private-source omissions; revocation; unchanged offer mail and NOTIFY exclusion; keyboard, phone and axe; read-only views.

Arithmetic fixtures: $400,000 with 20% down, 360 months gives **$888.89 at 0%**, **$1,918.56 at 6%**. A $10,000 deposit changes timing, not principal. COST's $85,000 before deposit and credit becomes **$73,000 settlement** after a $10,000 deposit and $2,000 usable credit. Unpaid deposit: $10,000 before closing plus $73,000 settlement equals **$83,000 remaining**. Unknown treatment or local coverage prevents completeness.

Live PA costs consume **RLT-41**, **RLT-42**, **RLT-115** and **RLT-114** local coverage; missing rows give subtotals. MD and NC norms await P3 packs. Assistance maxima are not proceeds. DOCS storage and DEAL creation do not block deterministic options. DEAL alone confirms contracts; NOTIFY retains offer exclusions.

Implementation checks relevant suites, types, lint and UI or concurrency proof. Schema rows run **`npm run db:generate`**, **`npm run db:check`** and local fresh and pre-change apply proof. Shared Neon has no migrations table: additive tables and nullable columns only, applied with owner OK through a reviewed new-statements-only script, **never `db:migrate`** or replay. Owner deploys manually; rollback disables entry points and preserves data.

## Open questions for the owner

- **Comps before LEGAL:** Show recent nearby recorded sales on the property facts panel before counsel's review? Recommend yes as plain recorded-sale facts with source and sale date, no adjustments or value estimate, as listing sites already do; counsel still reviews comps separately. **Until answered, the same per-state clearance gates comps and options off in production.**
- **1.0 scope:** Build offer options from cash to close, budget and state norms only, without comps, days on market or price history, to avoid producing a comparative market analysis before counsel's review? Recommend yes and revisit after LEGAL; **the spec builds this narrow version until answered**.
- **Source rights:** May Mecklenburg's permitted downloaded data enter household displays, function bundles and agent snapshots despite both metadata disclaimers about secondary distribution? Recommend counsel confirm those rights in writing; **until answered, do not enable the dataset or include its comps in agent shares**.
- **Licensing:** What licensed entity, supervision, behavior changes or capability restrictions does counsel require in each state? Recommend the narrow deterministic design as the review candidate; implement counsel's required changes before recording clearance.
- **Snapshot privacy:** Recommend buyer-confirmed named-agent snapshots with the exact disclosure preview, including the warning that outputs can reveal loan amount and down payment, immediate future-read revocation and no share email; sharing stays off pending acceptance.
- **Optional AI spend and privacy:** Recommend deterministic-only at **$0** initially; later approve a separate **$10 monthly** OFFER cap and exact no-retention input rights if desired. Twenty explanations are about $2.32 typical or $5.56 at ceilings; free Gateway credits lack ZDR eligibility, and no automatic credit purchase is authorized.
- **Paid comps:** Recommend defer ATTOM. Its 30-day evaluation is not free production use; Basic starts at $500 monthly and Premium comps needs a written coverage, usage and rights quote before paid activation. Public gaps remain visible with no key.
