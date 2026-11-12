# Cash to close and assistance programs

| | |
| --- | --- |
| **Status** | Proposed; documentation only. Approval precedes product implementation. |
| **Spec path** | `docs/specs/cash-to-close.md` |
| **Tracking** | [RLT-8](https://linear.app/jongodb/issue/RLT-8), P1 COST; outcomes [RLT-48](https://linear.app/jongodb/issue/RLT-48) and [RLT-49](https://linear.app/jongodb/issue/RLT-49). |
| **Depends on** | [Product vision](product-vision.md), Cash to close, pre-contract Plan work and Principles 7, 8, 10–12; [CORE](deal-model.md), [RULES](state-rules.md), [PA](state-pa.md), [PLAN](plan.md), [PROP](property-facts.md), [CI](ci-hardening.md). Their entities, authorization, calculators, provenance and rollout contracts remain authoritative. |
| **Scope** | Household planning estimates and official assistance references inside the Plan. No eligibility decision, underwriting, document ingestion, offer generation or money movement. |

## Problem and decisions

A household needs to distinguish down payment, closing costs, money spent before settlement and credits. A statewide percentage hides local taxes and unknown fees. A program headline is neither approval nor money available at settlement.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Consume RULES tax/fee results, allocation, gaps and status unchanged. | COST must not become a second rules engine. |
| Require explicit down payment and entered provider figures for unpriced costs. | Financing type and national averages establish neither a fee nor approval. |
| Link PA's current title filing; accept a quote in P1 rather than implement its rating system. | A filed base premium cannot establish selected coverage or the complete title bill. |
| Separate costs before closing from settlement funds. | Paid inspections and credited deposits must not be charged twice. |
| Keep estimate figures and raw inputs household-only, with no P1 sharing feature. | CORE professional Step access grants no arbitrary money/budget access. |
| Publish PHFA criteria without collecting sensitive eligibility facts or program interests. | Useful references need no income, composition, credit or asset profile. |
| Save inputs through PLAN intake; compute totals without storing them. | Preserve one fact writer, provenance and context without a financial ledger. |
| Use reviewed program-reference files alongside state packs. | Add programs as data without an eligibility engine or changes to RULES' conditions. |
| Add no paid service, AI call, account or schedule. | National gaps, entered figures and links work with every paid key absent. |

At **3c5c498**, `lib/db/schema.ts` has CORE/RULES tables and PROP storage; `lib/plans/` and `lib/deals/` are absent and `lib/authz.ts` still has search guards. RULES implements `createRuleEngine`, tax/fee calculators and pack import. Census supplies current address-key-aware jurisdictions; search is a home list and home detail composes jurisdiction/property facts. Use **RLT-34's command/authorization rows** and **RLT-54's source/panel rows** for work in progress; their scaffolding does not prove outcome completion. No COST geocoder or enrichment adapter.

## Entry and presentation

Replace the placeholders in PLAN's existing **Understand cash to close** and **Ask about homebuyer assistance** details. Buyer/partner also get **Estimate cash to close** on home detail, linking to the same Plan detail for that authorized home. Another home's link follows PLAN's read-only preview; only **Use this home** changes context. No amount on search cards. No home: **Choose a saved home to see its costs and programs. Not on file · Ask your lender or title company**; never ask for a typed county.

Preserve PLAN's Step identity, owners, pins, completion and change review. Viewing, saving figures or following a link never completes work. Completion uses PLAN/RLT-46 and proves review, not approval, eligibility or payment. COST adds no generated Steps; local follow-ups use PLAN's gap handling/deduplication.

Every estimate, including incomplete/cash cases, shows **Estimate, not a Loan Estimate**, address, price basis, financing, calculation time and either **Known costs subtotal** or **Estimated cash to close**. Always show:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

Help: **Use your lender's Loan Estimate and Closing Disclosure for its loan terms and closing figures. Confirm settlement figures with your title company or attorney.** Link the [CFPB Loan Estimate](https://www.consumerfinance.gov/owning-a-home/loan-estimate/) and [Closing Disclosure](https://www.consumerfinance.gov/owning-a-home/closing-disclosure/) explainers. These documents take precedence over planning arithmetic; transcription makes Realti neither issuer nor verifier. Cash: **Ask your title company or attorney for your settlement statement**; do not promise mortgage disclosures.

Each row shows household amount/range, precision, customary payer separately from actual allocation, payment timing, source/as-of, assumptions and follow-up. Precision labels: **Exact entered figure**, **Calculated estimate**, **Entered range**, **Not applicable**, **Not on file**. “Exact” describes the supplied figure, not a final bill. No generic closing-cost percentage. Missing dates: **As-of date: Not on file**. Entry/check dates never substitute for a quote's date, tax year or rule effective date.

Reuse **RLT-40's shared rule-source/status component**, including original verification badge and live Needs re-check, Retired, Rule updated and overdue warnings, plus corrections under its guards. Non-rule sources use its source/date presentation, with **Reference checked**, never an invented Confirmed badge. Local gaps retain **Local rule not on file: ask your title company**.

Phone order: inputs, subtotal/missing lines, settlement costs, before-closing costs, deposits/credits, help. One column, semantic headings/definition lists, no horizontal scrolling at 320 CSS px/200% zoom, text statuses, labeled amount/range/date fields, 44px controls and keyboard access. Preserve focus/input on errors, associate inline errors with fields and announce recalculation after Save. Loading, empty, partial, stale and retry states retain notices/follow-ups. Copy lives in `lib/copy/cash-to-close.ts`; use existing design tokens.

## Inputs, provenance and context

All writes use **PLAN RLT-44's sole intake writer**, revision/Plan lock, server-derived actor/time and `{value, provenance, asOf}` wrappers. Normal edits are household_confirmed; PLAN's separate reported-professional-confirmation action supplies professional_confirmed and its honest label. Exemption eligible/ineligible requires title/attorney confirmation there. Document_confirmed remains DEAL/DOCS' guarded adapter. Clearing deletes evidence; zero/false are known, never empty. Clients cannot select provenance/actor.

| Input | Source and behavior |
| --- | --- |
| Price | `homes.price_cents` with existing provenance, explicitly confirmed as planning price; or entered planning amount. Show listing/entered/offer basis, never “accepted” by inference. Legacy missing source/date stays missing; unrelated `updated_at` is not price as-of. No price default. |
| Location | CORE's current jurisdiction DTO, Census source/resolution date, subdivision/place classification and school districts. Postal city and vendor fields cannot identify a taxing unit. Address mismatch immediately masks old geography. |
| Parcel/assessment/annual tax | Read-only PROP source/value dates and tax year. Existing `homes.tax_annual_cents` remains separately labeled listing/entered, not assessor-certified. Conflicts stay separate; no automatic tax-base, proration or prepaid calculation. Regrid stays disabled, even with a key. |
| Financing | PLAN `household.financing`: cash/conventional/fha/va/usda/other/unknown. Unknown asks lender; no minimum down payment, rate, approval, mortgage insurance or program inferred. |
| Down payment | Choose dollars or percentage (integer BPS 0–10000), never both. Use confirmed price, integer arithmetic and half-up final cent. Explicit zero allowed, no default. Cash uses full price as **Purchase funds (cash)**, without another down-payment charge. |
| Tax bases/date/allocation | Only selected pack declarations through PLAN. PA uses `money.stateTransferTaxable`, `money.localTransferTaxable`, `events.closingPlanned` and separate BPS keys from PA. Explicitly confirm bases; never silently copy price/assessment/loan. First-time status proves no exemption. |
| Settlement date | Household planning date maps only to a matching pack-declared planned event. Never substitute today, move target or effective date. An actual-event selector needs that actual confirmed event. |
| Provider figures | Source category, source date (or explicit unknown) and relevant provider role; optional organization label ≤100 plain-text chars, no person/account identifiers. LE transcription records document date and section/item, no borrower/loan identifiers, upload or OCR. Unknown source date retains a gap and cannot support completeness. |
| Timing/credits | Each cost: due at settlement, due before settlement, already paid or unknown. Deposits/credits need exact amounts, source/date and reported professional confirmation of credit treatment. Already paid is a household report, never bank verification. |

COST inputs occupy `costs` within PLAN's **home UUID/address-key intake entry**, under its existing 128 KiB cap. They are not undeclared `money.*` passed to RULES. Declared tax/fee inputs remain in PLAN's existing generic maps with their existing meaning.

Minimal validated COST shape: schemaVersion 1; price selection `{kind: entered|home|offer, amountCents, sourceRef, basisHash}`; down-payment mode/value; ordered cost entries; exact deposit/credit entries; and explicit no-deposit/no-credit/no-additional-cost answers. Price, amounts, timing and confirmations carry PLAN wrappers. `sourceRef` records entered source kind (`household`, `loan_estimate`, `provider_quote`, `professional_report`), nullable source date, nullable LE section/item, optional organization label; server-generated hashes bind the selected source value/address, not a client revision claim. Cost entries have UUID, category from the line table, plain label ≤100 chars, low/high cents (equal for exact), timing, sourceRef and confirmation basis hash. At most 50 cost entries and 20 deposits/credits per context; unknown fields rejected. No arbitrary narrative/underwriting bucket. Saves preserve other namespaces; events record changed keys/scopes/provenance/revision only, not financial values.

### Offers and Deals

An accessible draft/sent/acknowledged offer exposes **Use this offer price for the estimate** to buyer/partner, requiring confirmation of that price/value hash. It never changes/sends the offer or creates a Deal. Offer edits invalidate the selection until reconfirmed; withdrawn/deleted references become unavailable. Draft price stays hidden from professionals. Selecting an offer price establishes neither tax base nor signed consideration.

CORE's active Deal fixes PLAN's displayed home, but P1 inputs remain **Before-contract planning figures**. Deal existence/effective date supplies no price, loan, settlement date or credit. Changed/deleted linked homes cannot establish a signed property's context: show **Deal estimate: Not on file · Confirm contract figures and property with your title company**; separate saved-home previews remain outside that Deal.

**P2 DEAL** owns confirmed contract/price/jurisdiction adapters, actual dates, Deal-scoped inputs/history and negotiated terms. **P2 DOCS** owns LE/CD bytes and comparisons. **P2 OFFER** owns scenarios, proposed credits, monthly payments and explicit offer-option sharing. No simulation of those features; successive Deals inherit no confirmed financial terms.

## Lines and sources

Sources below were checked **2026-11-12**; this research grants no pack check/confirmation. Every entered figure retains its actual source date and entry time. A public explanation establishes the question, not the household's amount.

| Line | Source/as-of | Customary payer / allocation | Precision or gap |
| --- | --- | --- | --- |
| Down payment / cash purchase funds | Confirmed price and household choice, confirmation dates; [CFPB LE](https://www.consumerfinance.gov/owning-a-home/loan-estimate/). | Buyer; no per-partner contribution assumptions. | Calculated; missing → **Not on file · Ask your lender** (cash price: agent/title). |
| Transfer, recordation, excise taxes | RULES selected versions, citations, effective event/date and live status; PA RLT-42 supplies locals/zeros. | Show total levy, customary split and actual allocation basis separately; include RULES buyer amount only. Preserve statutory liability/conflicts. | Calculated per component; missing base/date/rule/allocation/coverage → **Not on file · Ask your title company**. Keep valid independent components in subtotal. |
| Title insurance / bundled services | Entered quote or identified LE item; PA [TIRBOP index](https://patitleratingbureau.org/tirbop-rate-manual/) and [filed manual](https://patitleratingbureau.org/wp-content/uploads/2026/11/TIRBOP-Rate-Manual-FINAL-APPROVED-11-01-26-4932-5924-1403-v1.pdf), amended through **2026-11-01**. | Borrower generally buys lender policy [CFPB title guidance](https://www.consumerfinance.gov/owning-a-home/close/shop-for-title-insurance-and-other-closing-services/). Owner-policy/local custom **Not on file · Ask your title company** until residential evidence exists; entered buyer share is not proof of custom. | Exact quote/quoted range; otherwise **Not on file · Ask your title company for policies, bundled services and add-ons**. No automatic percentage. |
| Recording service fees | Recorder's instrument schedule or title/LE figure; [Allegheny schedule](https://www.alleghenycounty.us/Services/Property-Assessments-and-Real-Estate/Recording-Documents/Fee-Schedule) is an official example. Effective date separate from check date. | Custom **Not on file · Ask your title company** unless cited local data establishes it. Entered amount is buyer share. | Exact/range, or usable RULES fixed fee only with confirmed scope/instrument/count/payer. No assumed document/page count. A recorder collecting taxes does not establish a county tax. |
| Lender charges | Only household-transcribed **Loan Estimate** A–C item amounts/document date: origination/points, appraisal, other lender-required services [CFPB LE](https://www.consumerfinance.gov/owning-a-home/loan-estimate/). | Borrower's disclosed charges; contributions are separate confirmed credits. | Exact entries only; otherwise **Not on file · Ask your lender for a Loan Estimate**. No fee defaults/ranges by loan type. Cash: borrowing-only lines Not applicable. |
| Prepaid property taxes / tax adjustments | Lender/title figure, date and covered period; PROP annual tax/year is context only. [CFPB CD](https://www.consumerfinance.gov/owning-a-home/closing-disclosure/) explains adjustments. | Supplied buyer amount; seller reimbursement separate. Customary proration **Not on file · Ask your title company** until established. | Exact/provider range; otherwise **Not on file · Ask your lender or title company**. No guessed escrow months, reassessment, homestead or millage math. |
| Prepaid insurance/interest; initial escrow | Separate LE F/G items/date/periods, or insurance quote [CFPB insurance guidance](https://www.consumerfinance.gov/owning-a-home/close/shop-for-homeowners-insurance/). | Buyer/borrower, with confirmed payment periods/timing. PROP hazards cannot set premiums. | Exact/provider range (LE entries exact); otherwise **Not on file · Ask your lender and insurance agent**. No assumed annual premium/days/cushion. Cash removes loan interest/escrow only. |
| HOA/condo transfer, certificate, contribution, prorated dues | Distinct association/manager/title quote or resale-package figure, date/purpose. PA resale tasks supply questions, not fees. | Custom **Not on file · Ask your agent or title company**; record actual buyer share. | Exact/provider range; both HOA and condo confirmed false → Not applicable; either unknown → gap. Never infer a fee from property type. |
| Inspections | Inspector quote/date for elected general/additional inspections [CFPB inspection guidance](https://www.consumerfinance.gov/owning-a-home/close/schedule-a-home-inspection/). | Buyer commissioning independent inspection; actual allocation may differ. | Exact/quoted range; otherwise **Not on file · Ask your inspector**. Timing explicitly confirmed, never automatically charged at settlement. |
| Agent/attorney, survey, other settlement services | Agreement/quote, date and buyer amount. PLAN owns agent-pay review. | Agreement-specific; custom **Not on file · Ask your agent, attorney or title company**. | Separate bounded exact/range rows; default **Other settlement costs: Not on file · Ask your title company**. No commission default. “No additional costs reported” requires reported professional confirmation. |
| Deposits / credits / already paid | Exact entered amounts/source/date and confirmed treatment; [CFPB reconciliation](https://www.consumerfinance.gov/owning-a-home/loan-estimate/). | Household reports supplied funds/contributions; no seller net-proceeds calculator. | Exact only; unknown ≠ $0. Program listings supply no credit; no deposit suggestions or payment controls. |

No source for a customary payer means the explicit payer gap, even when an entered buyer amount is known. A sourced actual allocation can support arithmetic without inventing a customary practice. Rule-derived fees retain RULES' recipient/refund/credit fields; recipient is not payer.

### PA title scope

**Publisher: Title Insurance Rating Bureau of Pennsylvania (TIRBOP); filing/approval authority: Pennsylvania Insurance Department.** The current linked manual's cover/preamble identify the November 1, 2026 amendment. §5.50 contains Company/Agent sale/non-sale schedules, §5.51 a different procedure; §§5.2/5.9 cover simultaneous/enhanced policies and §§2–3 services/additional charges. Older indexed 2024 copies are not this filing. Do not reproduce policy/endorsement text.

P1 shows the filing link/date and accepts a quote. Capture owner/lender/both/unknown coverage and whether search/settlement/add-ons are included (yes/no/unknown). Unknown inclusions leave **Title add-ons: Not on file · Ask your title company**. A combined quote and separately entered LE premiums are alternatives: explicitly select one layout, never sum both or add a generic search/settlement fee to a bundle. A full filed-rate calculator is later approved scope, not an unstated RLT-48 requirement.

### State examples and gaps

These are **pack-result fixtures**, never COST constants. At a confirmed $400,000 taxable base and an independently sourced customary half split where permitted:

| Case | Expected result / limit |
| --- | --- |
| PA near 2% | [Recorder's Shaler example](https://www.alleghenycounty.us/Services/Property-Assessments-and-Real-Estate/Realty-Transfer-Taxes): 1% state + 0.5% municipal + 0.5% school → $8,000 total, $4,000 illustrated buyer share. No statewide/local-default fallback. |
| Philadelphia 4.578% | [City rate](https://www.phila.gov/services/payments-assistance-taxes/taxes/property-and-real-estate-taxes/realty-transfer-tax/): 1% + 3.578% → $18,312 total, $9,156 by customary half. PA records **2025-07-01** local effectiveness from [rate history](https://www.phila.gov/departments/department-of-revenue/forms-documents/regulations-rulings/tax-rate-history/). Keep PA's joint-liability explanation. |
| Pittsburgh 5% | Recorder's Pittsburgh/Pittsburgh school example: 1% + 3% + 1% → $20,000 total, $10,000 illustrated half. PA distinguishes Baldwin-Whitehall and flags [City Finance's conflicting 2% City listing](https://www.pittsburghpa.gov/City-Government/Finance-Budget/Taxes). Affected lines stay Not on file until RLT-42 resolves conflict/component dates; this example is no citywide publication authority. |
| Future MD | [Tax–Property §13-203(b)](https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtp&section=13-203) has qualifying 0.25% state tax paid entirely by seller: buyer $0/seller $1,000. RULES exemption adjusts rate **and liability**, not a whole-tax waiver. Unknown attestation keeps ordinary amount plus unconfirmed alternative; locals unchanged. General first-time status alone proves nothing. |
| Future NC | [NCREC explanation](https://bulletins.ncrec.gov/due-diligence-fees-when-must-they-be-deposited/) supports fee-to-seller/closing-credit context, not an amount or universal current contract term. NC pack declares money key and RULES fee timing/refund/credit treatment. A paid, confirmed price-credit fee reduces settlement funds once, not also an extra closing charge. No form text/refund determination. |

PA owns in-use geographic keys/zeros, joint liability versus custom, separate negotiated allocation keys, exclusions and the **1% combined local cap check** with evidenced exceptions in RLT-42. COST consumes those decisions. Missing municipality/district, conflict or coverage preserves known amounts as a subtotal. RLT-114 keeps missing resale topics visible too; an estimate is no clearance.

MD/NC packs are **P3**. Until present/current, national/manual figures work with **State/local taxes and fees: Not on file · Ask your title company** and the local gap. No inferred MD exemption or NC fee/zero from state alone. Fixture-only MD/NC cases prove consumption/extensibility without live import/readiness. No state-specific fee/exemption/payer branches.

## Arithmetic and completeness

Use integer cents and checked sums; rational/BPS arithmetic, half-up down-payment rounding. Reject negative/nonfinite entries, low > high, down payment > price and overflow. COST amounts/price cap at **10,000,000,000 cents**, matching existing home/offer bounds; RULES retains declaration-specific bounds. Supplied zero requires source/treatment. No silent clamping.

Each cost represents **buyer share** and confirmed timing. RULES supplies tax allocations, with no manual total-tax override to hide coverage gaps. Entered provider figures replace their selected charge. Map title/recording/inspection items from LE A–C to their existing rows; source section/item cannot be selected twice. LE lump-sum totals are display-only, never summed with items. Unknown bundle overlap is a gap.

Let **P** = down payment/full cash price, **C** = buyer costs due at settlement, **D** = confirmed deposits/prepaid purchase funds credited to price, **K** = confirmed contributions/credits not netted into another line. Settlement estimate: **P + C − D − K**. Before-closing service costs are separate; once paid they cannot remain in C. A paid pack fee credited to price goes in D, not also C; noncredited fees follow confirmed timing. Conditional/unknown credit is not deducted.

Credits require PLAN's reported professional confirmation: lender for lender/assistance proceeds; title/attorney for settlement credit/deposits. Record amount/source/date and **Not already included in another entered figure**. Net quotes must identify included credits so K cannot repeat them. Program maxima never become proceeds. Financed costs without confirmed cash/financed allocation remain a gap. Negative result: **Calculation needs review · Ask your lender or title company**, signed arithmetic in details, no refund promise.

Ranges must be transcribed provider ranges, not Realti averages/buffers. Sum cost endpoints independently and subtract exact confirmed credits from both. Ordinary tax and possible exemption are alternatives, not range bounds. A complete range is **Estimated cash to close: <low>–<high>**.

Complete requires known price/funding; every expected applicable line priced or explicitly confirmed Not applicable; known timing/allocations; deposit/credit/no-credit answers; no unresolved duplication/conflict; current usable tax coverage and required source dates. Title add-ons/other costs never disappear. Inspection not ordered/waived is explicit, never inferred from offer flags. Cash removes borrowing-only lines.

Otherwise show **Known costs subtotal** plus every unpriced/unresolved line beside it. Sum only safely classified known buyer costs, without zero-filling or implying an upper bound. Unknown P: **Down payment/purchase funds not included**. Known credits remain separate until complete reconciliation. Show **Remaining before-closing costs**, **Reported already paid**, and an unsummed unknown-timing list. No numeric subtotal when nothing is safely summable. Unrelated guidance gaps remain visible without suppressing independent priced lines.

Recompute current views on reads without changing Steps/pins/completion. RULES excludes stale/retired/unchecked/expired selected content, never falls back to an older rate. Source quote dates remain visible; invent no quote expiry. Price/selected-offer/financing/address changes mark dependent entries **Needs confirmation** and exclude them until reconfirmed; use stored confirmation-basis hashes, including relevant declared bases/date, to detect changes. No historical total presented as current.

## Assistance reference (RLT-49)

Fixed copy: **You may qualify — check with PHFA or a participating lender. Realti has not checked eligibility.** Show **Published criteria, not an eligibility check** and Principle 8's notice. This appears for every PA reference viewer, not after matching finances. Geography selects reference scope only; financing/first-time/price answers never hide programs or produce a score, eligibility badge, matched count, “best program” or estimate credit.

| Initial PA order / official source | Published reference |
| --- | --- |
| [Keystone Home Loan](https://www.phfa.org/programs/purchase/khl.aspx) | First mortgage, not a grant. Short summary of first-time definition and targeted-area/veteran exceptions; official income/acquisition-price limits link. Ability-to-pay/credit remain lender determinations; no universal PHFA 660 threshold. |
| [Keystone Advantage](https://www.phfa.org/programs/assistance/keystone-advantage.aspx) | Second mortgage: up to 4% of price/market value or $6,000, whichever is less; 0%, monthly repayment over ten years. Published 660 minimum credit score and $50,000 liquid-assets limit **after funds needed to close**; link exceptions/other conditions. |
| [K-FIT](https://www.phfa.org/programs/assistance/kfit.aspx) | Second mortgage: 5% of lesser price/appraised value; 10% annual forgiveness over ten years, subject to terms. Published 660 minimum and $50,000 liquid-assets limit after closing funds. Link first-mortgage compatibility and combination restrictions; no stacking calculator. |
| [Other PHFA assistance](https://www.phfa.org/programs/assistance/) | Link-only PHFA Grant, K-DATE, ACCESS and Employer Assisted Housing, with no inferred disability/employer. HOMEstead is mentioned in the [purchase overview](https://www.phfa.org/programs/purchase/) but its linked detail returned 404: **HOMEstead details: Not on file · Ask PHFA**, linking the working overview; do not claim closure. |

Link the unranked [official participating-lender directory](https://www.phfa.org/homebuyers/participatinglenders.aspx). No application, contact, lead transmission or referral placement.

### Limits and sensitive data

Keystone Home [Appendix A](https://www.phfa.org/forms/sellersguide/appendices/a.pdf), verified at [PHFA's public pm host](https://pm.phfa.org/forms/sellersguide/appendices/a.pdf), is **July 2026**, effective for reservations on/after **2026-07-01**. It separates 1–2 member and 3-or-more households; later pages contain targeted tracts/block groups.

**P1 links limit tables, without importing numbers or evaluating them.** Under resolved county name show **See PHFA's published purchase-price and income limits — effective for reservations on or after July 1, 2026; link checked November 12, 2026**, naming both size categories as categories to read, never inputs. The www PDF timed out while the official pm copy loaded; record health per link and offer the working copy. No guessed county deep link, targeted-area inference or comparison of listing price with acquisition cost. Other programs do not inherit Keystone Home limits. Local programs beyond PHFA: **Local assistance programs: Not on file · Ask your lender or housing counselor**.

**Collect none** of income/bands, household size/composition, age, disability, dependants, veteran status, employer, credit score, assets, bank balances, SSN or underwriting documents for this feature. No questionnaire, localStorage, program interests/favorites or click analytics. Never infer them from names, member counts, roles, Census/PROP or documents. PLAN's existing optional purchase facts remain its own intake; RLT-49 adds none. Public eligibility criteria are not neighborhood demographics and never enter PROP, fit/sort/scoring or RULES AI.

### Catalog and upkeep

Strict optional **`data/assistance-programs/<USPS>.json`**, one national reader. Root schemaVersion 1, state, positive release, records. Record fields: stable id/order/name; kind mortgage/assistance/directory; CORE/RULES geographic scope; officialUrl; original summary/public criteria; sources `{url,publisher,locator,sourcePeriod,effectiveFrom,checkedAt,checkDueAt,health}` with nullable source period/effective date and health healthy/failed/changed; optional limitsLink/category labels. At most 100 records/256 KiB per state and 2,000 characters per summary/criteria field. Reject unknown fields/applicant attributes, executable predicates/templates and provider payloads. No copied full tables/forms. Source dates unknown display Not on file; checkedAt is actual verification, never invented effectiveness.

Reference data sits alongside RULES packs, not in a new rule/eligibility schema. Reuse HTTPS/source-rights validation and source/date UI; do not invent rule Confirmed status or snapshot quotes. Public availability is not permission to copy full materials. Existing RULES **assistance** readiness evidence links catalog/release/sources and records actual owner review; file merge does not confirm a rule or open a state.

The **owner** checks official pages/links/announced changes **every 30 days and July 1 at minimum**, before publishing changed criteria. checkDueAt is end of the earlier next 30-day date or next July 1 UTC; that day's actual check satisfies July 1, a June check does not. Review announced effective changes before use. Updates are ordinary reviewed data PRs; no runtime scrape, page fetch, paid monitor, new scheduler or deploy-derived verification date.

Overdue/failed/changed-unreviewed required source: retain name/link and original checked date, show **Program details need re-check · Confirm current terms with PHFA**, suppress stale numeric/eligibility summaries and limit-effectiveness claims. Broken link: **Details: Not on file · Ask PHFA or your lender**, retaining a working official index. Step completion clears no warning/readiness gap; owner revisits assistance evidence after changes/overdue checks.

MD/NC details are **P3**. P1 catalog data supplies only links to [Maryland Mortgage Program](https://mmp.maryland.gov/) / [NCHFA](https://www.nchfa.com/home-buyers), checked 2026-11-12, with **Program details: Not on file · Ask your lender**. No absent-catalog agency URL invented. New state programs require reviewed data only, no state branch/key/account. Public launch still needs the full RULES/vision readiness gate.

## Visibility and deletion

CORE authorization precedes computation/serialization. Never pass a full estimate to a professional component and hide it visually.

| Viewer | COST access |
| --- | --- |
| Buyer/partner | Same estimate, inputs/provenance and save/reconfirm/clear actions. No per-partner private budget. Buyer-only invite/offer-send/document-grant powers unchanged. |
| Active search / exact-Deal agent | Authorized Step/public reference/history only. **The household's estimate is private. Ask the household what they want to discuss.** No selected price basis, down payment, LE figures, credits, totals/ranges, raw intake, financial-edit history or missing-amount counts. Existing sent-offer visibility applies only to that offer. |
| Lender | CORE's financing-or-personally-assigned same-Deal Steps; no search-wide/pre-contract Plan or estimate access. Public guidance through an accessible Step has no personalized payload. ROOM owns later onboarding/surfaces. |
| Title/attorney/inspector/insurance | Personally assigned same-Deal Steps and separately authorized Documents only; no estimate/intake or other providers' quotes. Role ownership alone grants nothing. |
| Family/friend | Existing homes/votes/comments and public PROP costs; no Plan/COST, offers or private input/history. |
| Anonymous/removed/wrong household or Deal | No personalized fields/IDs/counts; CORE unauthenticated/not-found behavior on reads and direct actions. Re-invitation revives no old grants. |

Professionals never receive underwriting, savings/income/composition, raw PLAN intake, unshared offer drafts/options or a COST estimate through their role. A buyer's explicit same-Deal LE/CD Document grant under CORE/DOCS remains document access, not COST sharing. Step text/events/logs must not copy financial inputs to a broader audience. Public property price/tax is no path to private financing.

**Clear estimate inputs** removes this home/address COST namespace plus only declared facts this editor wrote, tracked by key and saved value hash. Never erase unrelated or later document-confirmed facts; concurrent changes require reload. It restores gaps, not zero. Home deletion removes its COST intake entries in the same command; address edits immediately mask old entries and offer clearing. Search deletion cascades Plan data. No saved totals or financial-value copies in events. TRUST owns account/export/backup retention and recorder-ID erasure; no new retention/backup-purge promise. Public program catalogs contain no household record. Logs: opaque IDs/static codes only, no amounts, organization labels, documents or source contents.

## Implementation and PR plan

Server-only `lib/cash-to-close/`: strict schemas, pure estimator consuming RULES DTOs, authorized reads and PLAN intake adapter. `lib/assistance-programs/`: strict catalog, freshness/geographic selection, no eligibility. Compose existing Plan details/household home link. No parallel dashboard, tax table, participant model, vault or job.

After `npm ci`, installed **Next 16.4.6** guides were read: fetching/mutating data, caching without Cache Components/React request memoization, Route Handlers and `after()`. COST rendering/prefetch is read-only and dynamic; authoritative Server Actions save/reconfirm/clear and revalidate after commit. Request-local React cache only; no shared auth/estimate cache, cookie cache or browser financial persistence. No new Route Handler, after callback or provider fetch. CORE/PROP retain their scheduling.

**No COST DDL:** reuse plans.facts/PLAN event storage, existing homes/offers, RULES packs/status tables and PROP DTOs; program references are files. If a schema need emerges, revise this spec first: new tables/nullable columns only, `npm run db:generate`, reviewed bounded/idempotent apply script containing only new statements, owner's OK. Shared Neon has **no Drizzle migrations table**: never db:migrate, replay, startup migration, real-DB tests or automatic backfill. Rollback retains additive data; owner alone deploys production, merge deploys nothing.

Both rows depend on CORE **RLT-34** commands/guards (after schema RLT-103), PLAN **RLT-44**, **RLT-45/45a**, **RLT-111/45c** and its RLT-110/RLT-46 prerequisites. RLT-48's rule integration needs RULES **RLT-36/36a**, **RLT-104/36b**, **RLT-37** evidence, **RLT-40** presentation and **RLT-114/36c** coverage, plus PA **RLT-41/42** for priced real content. RLT-38/39 check/freshness gates remain prerequisites to usable rules, never bypassed. RLT-49 consumes RLT-40 and RULES assistance-readiness storage; it needs neither RLT-48 nor a fully priced PA pack to display references. PROP RLT-54 supplies available fact context; missing/disabled parcel sources block no COST screen. Pure fixtures/national gaps may precede content; live tax publication cannot.

| PR / issue | Changes | First failing test (suite names `docs/specs/cash-to-close.md`) | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-48: Estimate and Plan detail.** Dependencies above. | Integer estimator, RULES taxes/fees/gaps/status; household-only sourced intake through RLT-44, offer-price confirmation/reset/home link, provider entries and explicit gaps. No title-rate engine. | `tests/cash-to-close/estimate.test.ts`: **“Missing local coverage keeps known buyer costs a subtotal.”** Confirmed price/down payment and some taxes, missing local/school component: retained amounts cite sources/payers, no full-total label, explicit Ask-title gap. | **None.** Owner reviews release; prerequisite schema/import/check/confirmation follows those projects' reviewed scripts/OK. No new key/account/spend. Manual deployment only. |
| **RLT-49: PHFA assistance reference.** Independent of RLT-48; CORE/PLAN/shared presentation/readiness dependencies above. | Catalogs, qualified PHFA facts/official dated limits link, freshness/failure states, no sensitive intake; MD/NC link-only and national gaps. Existing assistance Step only. | `tests/assistance-programs/reference.test.ts`: **“PHFA criteria require no personal answers and decide no eligibility.”** Three required program cards/qualified thresholds, dated official limits link/fixed copy; no sensitive fields/result. | **None.** Owner reviews public-source/catalog changes, undertakes monthly/July upkeep and records assistance readiness after actual review. No new service/privacy activation. Manual deployment only. |

Two bounded PRs map to existing outcomes; no split needed. Start red, implement, prove behavior and require zero open `/review` findings. Additional acceptance:

- **Money:** synthetic $400k/20% down + $4k buyer tax + $1k settlement fee = $85k; $10k confirmed price deposit and $2k nonduplicated seller credit → $73k. Paid $500 inspection stays separate. Explicitly price/mark other expected rows Not applicable for completeness, then make one unknown to require subtotal. Cash/unknown financing/down payment, zero, rounding, bounds/overflow, ranges, negative-result review, duplicate LE items/title bundles/net quotes and conditional/financed costs covered; no invented bounds or zeros.
- **Rule consumers:** PA municipal/school geography, Philadelphia math, Pittsburgh conflict/district distinction, known non-place versus unknown, missing base/date/allocation, replacement/negotiated component split, status changes/no fallback. RLT-42 owns the cap test. MD seller-only attestation and NC fee credited once use fixtureOnly data. Arbitrary added-state keys work without code; no pack/paid keys yields national/manual behavior and zero provider calls.
- **Context/privacy:** source dates differ from entry dates; changed price/offer/address/financing forces relevant reconfirmation without Step mutation. A → B → A follows PLAN; acknowledgment never creates Deal. Clear/delete/revision races preserve unrelated/document-confirmed facts and omit financial values from events. Each CORE role/scope/direct action/revocation/re-invitation tested, including final DTO/RSC/Client props/history with private-money canaries; no CSS-only hiding or draft-price leak. Family retains PROP facts only.
- **Programs:** qualified program-specific thresholds and no personal inference; all cards despite unknown/negative first-time/financing answers; dated county link without limit comparison, no interests/click tracking/application data. Test 30-day boundary, June versus July 1, announced changes, missing HOMEstead detail/index fallback, suppressed stale criteria, missing catalog/MD/NC links, added-state data only and nested personal-field rejection. Completion never marks readiness.
- **UI:** existing Playwright/axe, phone/zoom/keyboard/error/focus/pending/retry, visible notice/source/as-of/payer and unresolved list. Prefetch/preview writes nothing; saves use sole writer. Fake clocks/sources/RULES/PROP and synthetic households; no external services/files.

Implementation checks: Vitest/PGlite, `npm test`, typecheck, lint, applicable Playwright/axe and CI-hardening lanes actually merged; concurrency uses only disposable local Postgres. This task changes **only this spec**; no product/tests/migrations/CI edits. GitHub Actions cannot currently start due to the owner's billing limit: do not wait for CI or change billing/workflows. Claude reviews/merges; never merge/deploy here.

## Open questions for the owner

None. No sensitive assistance intake, paid source/account, new retention promise or eligibility service. Existing [RULES spend/privacy gates](state-rules.md#open-questions-for-the-owner) remain its own decisions; COST adds no budget and works with live jobs disabled.
