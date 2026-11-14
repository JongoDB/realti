# Realti product vision and roadmap

| | |
| --- | --- |
| **Status** | Approved in chat on 2026-11-10 |
| **Spec path** | `docs/specs/product-vision.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` and the specs that amend it |
| **Supersedes** | The v1 non-goals in `docs/specs/shared-search.md` and the non-goals in `docs/specs/ui-overhaul.md` that the table under Superseded non-goals lifts |
| **Tracking** | Linear team Realti (`RLT`), initiative "Realti 1.0: productization". This file is the source of truth. Linear mirrors it. |

This spec sets direction, rules, and order. It does not specify screens. Each project under Roadmap gets its own spec in `docs/specs/` before code, per `AGENTS.md`. Where a project spec and this one disagree on a rule under Principles, this one wins until it is amended.

## Problem

Zillow, Redfin, and Realtor.com are built around one shopper, or two partners, and are paid by agents. Zillow earned about 58% of its Q3 2026 revenue from agents (Premier Agent and Zillow Preferred). Their buyer tools end at search, tours, and a hand-off to an agent. Zillow's buyer hub (June 2026) adds budget, offer, and close milestones with the agent and loan officer, but routes buyers to agents who pay Zillow.

After an offer, the tools belong to someone else. Dotloop, SkySlope, Open to Close, and Lone Wolf belong to the brokerage. Qualia Connect belongs to the title company. Compass One serves Compass clients only. No product gives the household a workspace it owns that also holds the agent, the lender, and the title company.

The process itself is opaque, and it differs by state. Pennsylvania splits transfer tax across about 2,560 municipalities and 500 school districts. Maryland gives buyers short windows to cancel after condo, HOA, and disclosure documents. North Carolina requires an attorney at closing and pays a due diligence fee to the seller on the effective date. No public dataset encodes these rules. Buyers say so: 38% of first-time buyers named understanding the process as the hardest part (NAR 2025), and 39% of buyers want more transparency into steps and fees (ServiceLink 2026). One in four buyers was targeted by fraud during the deal.

Realti today stops at "offer request acknowledged." It has no lender, inspection, appraisal, title, attorney, deadline, or document.

## Vision

Realti is the household's homebuying workspace, from "we want to buy" to keys in hand. Each household gets a Plan built from its state, county, municipality, financing, and situation. When the purchase contract is signed, the Plan becomes a timeline of dated deadlines with an owner on every step. The agent, lender, title company or attorney, inspector, and insurance agent work inside it. Every step says why it exists and where the rule comes from.

The first deal realti carries is the owner's own purchase. The roadmap is full productization: a public product in Pennsylvania, Maryland, and North Carolina, built to add the remaining states without new code.

## Principles

These are rules, not goals. A project spec may not relax one. Changing one means amending this spec.

1. **The household owns the workspace.** The buyer owns the deal and its data. Professionals join by invite with scoped access. The workspace stays with the household when it changes agents.
2. **Agent-friendly, buyer-first.** Realti is the best place to work with your agent. It also works with no agent, and it makes the buyer agreement and the agent's pay plain.
3. **Taking part is free for every professional, forever.** An agent, lender, title company, attorney, inspector, or insurance agent never pays to join a household's deal.
4. **No leads, no referral fees.** Realti never sells, routes, or scores buyers for anyone. It never takes a fee for referring a settlement service (RESPA section 8).
5. **Buyers use realti free.** Revenue comes from a later pro tier for professionals (see Business model).
6. **Realti never moves money.** No earnest money, no wires, no payments between parties. It does help prevent wire fraud.
7. **Explain, organize, cite. Do not advise on rights.** Realti explains what a step or clause generally does, quotes the source, and extracts dates. It never says what a clause means for this household's rights. A judgment call becomes an "Ask your agent" or "Ask your attorney" task.
8. **AI shows its work.** Every AI output quotes or links its source. Every guide step, estimate, and AI answer shows "AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company."
9. **Realti never trains or fine-tunes AI models on household data or licensed listing data.** AI calls use providers' no-retention terms. MLS data is used at answer time only, and only where the license allows it.
10. **Facts about the parcel, never about the people.** Realti shows physical, legal, cost, utility, and hazard facts about a property. It shows no demographics, no crime data, and no neighborhood score.
11. **States are data, not code.** A new state is a reviewed state pack plus optional enrichment adapters. A feature must work on national data alone.
12. **Nothing silently missing.** A fact, rule, or local requirement that realti does not have shows as "Not on file" with who to ask.

## Who is in a deal

| Person | Access | How they join | Pays |
| --- | --- | --- | --- |
| Buyer | Owns the search and the deal. Everything. | Creates the search | Never |
| Partner | Everything the buyer sees, including household notes, offer drafts, and offer options | Buyer's invite | Never |
| Family or friend | Homes, votes, comments. No notes, offers, documents, or money. | Buyer's invite | Never |
| Buyer's agent | Full deal role: homes, Plan, timeline, shared documents, offer requests, assigned tasks | Buyer's invite | Never. Pro tier is optional. |
| Lender | Full deal role for financing steps and shared documents | Buyer's invite | Never |
| Title company or attorney, inspector, insurance agent | Light role: their own steps and the documents attached to them, on one deal | Buyer's invite, email code sign-in | Never |

The household can mark any professional's step done itself. The Plan never waits on a professional to adopt realti. The existing rule stands: no access without an account.

## The Plan and the timeline

- Every household has one Plan from the day the search is created, before a home is chosen.
- The Plan starts from household facts: state, county and municipality of the homes they look at, financing type, first-time buyer, home to sell, HOA or condo, well or septic.
- Before contract, the Plan is a checklist: get pre-approved, sign or review the buyer agreement, understand cash to close, check assistance programs, and the state's pre-offer steps.
- When the contract is signed, the household uploads it. AI extracts the effective date, each period, and each deadline, and quotes the clause for each one. The household confirms. The Plan becomes a timeline of dated deadlines.
- Each step shows its owner, its due date when there is one, why it exists, and its source.
- Steps include the state's buyer rights the household may not know about. Example: Maryland's 5-day window to cancel after a late disclosure, and its 7-day window after condo resale documents.
- Wire-fraud steps are built in: verify the title company's contact early, call that verified number to confirm wire instructions, and warn when anyone uploads wire instructions that differ.
- Post-closing steps include the homestead filing (Pennsylvania's deadline is March 1).

## State guides

### Content

Each state pack holds rules with this shape:

| Field | Meaning |
| --- | --- |
| Rule | One statement a household can act on |
| Applies when | The household or deal facts that turn it on |
| Source | Link plus the exact quoted source text |
| Effective date | When the source took effect |
| Last verified | When the source was last checked |
| Status | AI-drafted, or Confirmed |
| Reviewer | Who confirmed it |

The schema must express every variation found so far, including states that are not launching yet:

- attorney-required closings, and attorney review periods
- option periods, due diligence periods, and fees paid to the seller
- wet and dry funding
- mandatory disclosure, disclaimer, and caveat emptor regimes, with buyer rescission windows
- states that do not publish sale prices
- community property
- per-state buyer agreement rules (Texas SB 1968, Alabama, Mississippi)
- transfer, recordation, and excise taxes at state, county, and municipal levels, with customary splits and first-time buyer exemptions
- calendar-day versus business-day counting, and the date each period counts from

Texas and California fixtures test the schema even though neither launches in 1.0.

### Accuracy without a paid reviewer

1. Every rule stores its quoted source text.
2. A second, independent AI pass checks each rule against its quote. Mismatches go to a review queue.
3. A rule is AI-drafted until the owner reviews it or agent corrections settle it. Status is visible to users.
4. Scheduled re-crawls diff each source. A changed statute, form, or tax table sends the rules built on it back to "needs re-check."
5. Agents and attorneys get Suggest a correction.
6. Realti never reproduces members-only form text (PAR, Maryland REALTORS, GCAAR). It explains clauses in its own words and reads deadlines from the household's own signed copy.

Sources are re-checked every July 1 at minimum. Maryland county rates and North Carolina forms change around then.

### Local depth

State rules cover the whole state. Local costs and requirements are filled for the jurisdictions households actually look at. Realti derives county, municipality, and school district from each home's address. No one types a county. A jurisdiction with no local data gets an explicit "Local rule not on file: ask your title company" step.

### State order

Pennsylvania, then Maryland, then North Carolina. Public launch needs all three.

### State readiness checklist

A state opens to the public only when each item is done:

- state rules drafted, checked, and confirmed
- local cost table for the jurisdictions in use
- assistance programs and their official links
- enrichment adapters, if any
- MLS route chosen
- comps source chosen (MLS or a vendor in states that do not publish sale prices)
- licensing and legal-advice notes for the state
- buyer agreement rule

## Property facts

Each home shows facts a listing usually leaves out. Every fact carries its source and as-of date. What realti cannot find shows as Not on file.

| Fact | National source, every state | State enrichment now |
| --- | --- | --- |
| County, municipality, school district | US Census Geocoder | none |
| Flood zone | FEMA National Flood Hazard Layer | none |
| Hazard risk by area | FEMA National Risk Index, USFS Wildfire Risk to Communities | PA mine subsidence (DEP Mine Subsidence Insurance) |
| Public water or private well | EPA Community Water System Service Area Boundaries (shown as "likely") | none |
| Radon | EPA radon zones, with EPA's "test anyway" note | none |
| Noise | BTS National Transportation Noise Map | none |
| Internet and cell | FCC Broadband Data Collection, shown by area | none |
| Parcel, assessment, taxes | Regrid | MD SDAT and iMAP; NC OneMap; Philadelphia OPA and L&I |
| Sale history and comps | Public records; ATTOM where public records fall short | MD SDAT transfers; NC excise stamps; Allegheny County sales |
| Schools | Assigned district plus official state report card links. No ratings. | MD statewide attendance zones |
| Commute | Deferred | none |

Notes:

- Per-address broadband data is licensed (CostQuest fabric). Realti shows providers available in the area.
- GreatSchools forbids storing its data. Realti does not use it.
- ATTOM is national because 11 states do not publish sale prices (including Texas). Comps there need MLS data or a vendor.
- New enrichment adapters improve a state. They are never required for a feature to work.

## Cash to close and assistance programs

The Plan estimates cash to close for the home's state, county, and municipality. It shows each line, who customarily pays it, its source, and that it is an estimate. Examples it must handle: Pennsylvania transfer tax near 2% in most municipalities, 4.578% in Philadelphia, 5% in Pittsburgh; Maryland first-time buyers paying no state transfer tax; North Carolina's due diligence fee.

Realti shows assistance programs a household may qualify for (PHFA, Maryland Mortgage Program, NCHFA) with links to the official program. It never decides eligibility.

## AI

AI does three jobs:

1. **Read documents.** Extract dates and terms from the purchase contract, turn an inspection report into an issue list, compare the Loan Estimate to the Closing Disclosure, and explain what a clause generally does. Each answer quotes its source.
2. **Draft state rules.** See State guides.
3. **Offer options.** See below.

### Offer options

- Off by default. The household turns it on after a one-time notice that AI can make mistakes and this is not legal advice.
- Inputs: the home's price history and days on market, comparable sales, the household's budget and cash, cash to close for that place, and state norms such as North Carolina's due diligence fee.
- Output: two or three complete options (for example competitive, balanced, value). Each has price, earnest money, due diligence fee where the state has one, seller credit, contingencies, and closing date. Each shows its effect on cash to close and monthly payment, with reasoning and sources.
- It presents ranges and trade-offs. It never says "you should offer $X." The label is "Offer options," never "recommendation."
- Visible to the buyer and partners. Family never sees it. Share with agent is a button.
- Free, never part of a paid tier.
- Never sent. Choosing an option fills a draft offer request to the agent through the existing offer request flow. Households with no agent see "Review with an agent or attorney before you submit."

The legal review in phase P3 covers this feature explicitly. Pennsylvania and Maryland license anyone who, for consideration, aids a buyer in obtaining property or performs a comparative market analysis. The CFPA covers individually tailored financial advice, with an exclusion for licensed brokers. If counsel finds a license is needed, the fix is the brokerage route under Listing data.

## Documents and money

- Realti stores deal documents: pre-approval letter, buyer agreement, purchase contract, disclosures, HOA and condo packages, inspection reports, Loan Estimate, Closing Disclosure.
- Realti does not store the lender's underwriting paperwork: bank statements, pay stubs, tax returns. The Plan step for those says to use the lender's portal.
- No e-sign. Agents sign in their own tools. Realti takes in the signed copy.
- No money movement (Principle 6).

## Listing data

- The pasted-link reads in `docs/specs/buyer-brief.md` and the hotlinked galleries in `docs/specs/listing-gallery.md` stay, including for public households.
- Mitigations before private beta: a per-member read limit on persistent storage, a kill switch per listing site, no copying or storing of listing photos, a published takedown process, automatic replacement by a licensed feed wherever one covers the home, and legal review before public launch.
- Licensed feed: apply to Bright MLS direct data access first. It covers all of Maryland and southeastern and central Pennsylvania. Canopy MLS (Charlotte and Lake Norman) next, through its non-participant license. West Penn (Pittsburgh) offers IDX through brokers only and waits on whichever route works.
- At national scale, per-MLS licensing does not scale. The MLS project evaluates aggregators (MLS Grid, Cotality Trestle). Bridge is owned by Zillow and is a conflict.
- Fallback: a non-transacting licensed brokerage. It would also settle the licensing question for offer options and the CFPA exclusion. The P3 legal review decides whether realti needs it.
- Bypassing listing-site access controls stays permanently out of scope, as `docs/specs/shared-search.md` says.

## Notifications

Email first: a reminder for each dated step, sent to that step's owner, and a weekly digest of what changed. Web push from the installed web app next. Text messages last, for "due tomorrow" and "your window to cancel ends today." Native apps carry push once they ship.

## Data rights, security, privacy

Before private beta:

- encrypted document storage
- per-role document access
- an access log of who opened which document
- household export
- account and search deletion

The privacy policy states Principles 4 and 9.

Closed-deal data is shared only by opt-in, asked at closing. Realti publishes only aggregates of at least 10 deals per county per figure. A household can withdraw.

## Business model

Buyers use realti free. A pro tier for professionals sells cross-client work: one dashboard across all their clients' deals, reusable checklists and templates, their branding on invites, and brokerage team accounts and reports. Taking part in any one deal stays free (Principle 3). Billing ships in P4.

## Success

North star: deals closed with realti.

| Measure | Definition |
| --- | --- |
| Activated household | Within 7 days: a second member, the agent invited, and the Plan's starting facts entered |
| Retention | Households active in week 4 |
| Deal participation | Average participants per deal |
| Loop closure | Share of deals with a lender or a title participant |

Analytics are privacy-friendly, with no third-party ad tracking.

## Platforms and language

Web first, installable. A native iPhone app in P1 with Expo, on internal TestFlight first: a native shell around the web screens, then native screens on a typed API layer that shares types and validation with the web app (`docs/specs/native-apps.md`). Android later, from the same code. English at launch. Spanish in P4. User-facing text stays in `lib/copy`.

## Superseded non-goals

| Non-goal in `docs/specs/shared-search.md` or `docs/specs/ui-overhaul.md` | Now |
| --- | --- |
| Native iOS or Android apps | iPhone in P1, Android later, both with Expo |
| A licensed MLS / RESO feed implementation | P3 |
| MLS write-back, e-sign, offer PDFs, wiring instructions, earnest money, or a transaction platform | Realti becomes the household's deal workspace. E-sign, money movement, and MLS write-back stay out. Wiring becomes fraud prevention only. |
| Mortgage pre-approval | A Plan step and a lender role. Realti does not underwrite. |
| Tour scheduling or calendar sync | Not decided. Belongs to a later spec. |
| A realtor CRM or a cross-search inbox | The pro tier's cross-client dashboard in P4. Not a CRM. |
| Payments, billing, and subscriptions | Pro tier billing in P4 |
| Live updates, websockets, push notifications, or presence | Email in P1, web push in P3, text in P4. Presence stays out. |
| Map view, school ratings, flood data, commute isochrones, automated valuations | Flood data and assigned schools ship in P1. Ratings and automated valuations stay out. Map and commute wait for a later spec. |
| Public share links, guest access without an account | Stays out |
| Comment email notifications | Covered by the weekly digest |
| Notifications, activity feed (`ui-overhaul.md`) | P1 digest |
| A user may own at most one search … Multi-search portfolios are out of scope | A person may own up to 5 searches, each with its own members, invites and Plan (`docs/specs/search-management.md`, P1 SEARCHES) |

Still out: Editing a comment, automated import of Zillow favorites, and international addresses keep their existing status.

## Not decided here

Each project's spec decides:

- the AI model provider
- the analytics tool
- pro tier pricing
- exact product copy
- target dates, which are set once specs exist

## Roadmap

Each project gets a spec before code. Its first Linear issue is "Write `docs/specs/<slug>.md`." Its other issues state outcomes with acceptance criteria. Per-PR issues come from the approved spec's PR plan.

### P0: Foundations

| Code | Project | Outcome |
| --- | --- | --- |
| VISION | Product vision | This spec merged. Linear mirrors it. |
| CI | CI green and hardening | CI on GitHub passes, including the 6 Playwright failures from 2026-10-22. Sentry, env validation, security headers, persistent rate limits, query batching, `updateHome` in a transaction with provenance, legacy criteria table dropped. |
| CORE | Deal model and jurisdictions | Plan, Deal, Step, Participant, and Document exist in the data model. Every home resolves county, municipality, and school district from its address. |

### P1: Plan and Pennsylvania. Gate: the owner uses the Plan for a real purchase.

| Code | Project | Outcome |
| --- | --- | --- |
| RULES | State rules engine | State pack schema, Firecrawl ingestion, AI drafting with a second checking pass, statuses, re-crawl diffs, Suggest a correction. TX and CA schema fixtures pass. |
| PA | Pennsylvania guide | PA state pack confirmed. Local tables for the municipalities in use. |
| PLAN | Pre-contract Plan | Every household has a Plan with owners, reasons, and sources. |
| SEARCHES | Several searches and quick actions | A person owns up to 5 searches and can leave or delete one. Several homes leave a search at once. Tiles open their actions by press and hold, right-click or More (`docs/specs/search-management.md`). |
| COST | Cash to close and assistance programs | Estimate by state, county, and municipality. PHFA programs shown. |
| PROP | Property facts | The Property facts table, with sources and as-of dates. |
| NOTIFY | Email reminders and digest | Per-step reminders to owners. Weekly digest. |
| APPS | iPhone app | Versioned releases. An Expo iPhone app on internal TestFlight: a native shell around the web screens first, then native screens on a typed API layer. Android later, from the same code. |

### P2: Under contract. Gate: a household can go from offer to keys in realti.

| Code | Project | Outcome |
| --- | --- | --- |
| DEAL | Contract to timeline | Upload the signed contract, confirm extracted dates, get a dated timeline. |
| DOCS | Documents and wire-fraud safeguards | Document vault with per-role access. Verified title contact, confirm-by-phone step, changed-instructions warning. |
| ROOM | Deal room roles | Lender, title or attorney, inspector, and insurance roles. Ask your agent and Ask your attorney tasks. |
| OFFER | Offer options | Offer options as specified, with comps from public records. |

### P3: Ready for outside households. Gate: private beta.

| Code | Project | Outcome |
| --- | --- | --- |
| TRUST | Data rights and security | Encrypted documents, access log, export, deletion. |
| MD | Maryland guide | MD state pack confirmed. 24-jurisdiction cost table. Maryland Mortgage Program. |
| NC | North Carolina guide | NC state pack confirmed. County excise table. NCHFA programs. |
| LEGAL | Legal review and policies | Terms, privacy policy, AI notices. Counsel's review of brokerage licensing, unauthorized practice of law, the CFPA, and the listing-read mitigations. Brokerage route decided. |
| MLS | Licensed listing feed | Bright MLS feed live, Canopy next, aggregators evaluated. |
| BETA | Private beta readiness | Onboarding, waitlist, realti's own domain, web push, analytics for the Success measures. |

### P4: Public launch and growth. Gate: public launch.

| Code | Project | Outcome |
| --- | --- | --- |
| LAUNCH | Public launch | Open sign-up in PA, MD, and NC. `SIGNUP_ALLOWLIST` retired. |
| PRO | Pro tier | Cross-client dashboard, templates, branding, team accounts, billing. |
| DATA | Closed-deal benchmarks | Opt-in sharing at closing. County aggregates of at least 10 deals. |
| SCALE | National scale-out kit | State readiness checklist as a workflow. Next states chosen. |
| REACH | Text alerts and Spanish | Text messages for urgent steps. Spanish interface and AI explanations. |

### Later, parked

| Code | Project | Problem |
| --- | --- | --- |
| OWN | After the keys | Homestead filing, warranty windows, and maintenance after closing. |
| SELL | Buy and sell together | Households who must sell to buy, including sale contingencies. |

## Evidence

Research done on 2026-11-10. Re-verify before a project spec relies on it.

- Zillow buyer hub: https://zillow.mediaroom.com/2026-06-23-Zillow-launches-a-personalized-hub-that-guides-home-buyers-from-first-search-to-closing
- Zillow Q3 2026 revenue: https://www.sec.gov/Archives/edgar/data/0001617640/000161764026000068/q32026991.htm
- Realtor.com+: https://ace.rismedia.com/2026/01/21/promising-new-collaborative-home-search-experience-realtor-com-launches/
- NAR buyer agreements: https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements
- States diverging on buyer agreements: https://www.housingwire.com/articles/states-override-nar-buyer-agreement/
- Fidelity National Title laws and customs by state: https://media.fntic.com/ncs/chart/lawsandcustoms/FNTIC%20NCS_Laws%20and%20Customs_web.pdf
- ServiceLink 2026 buyer survey: https://www.housingwire.com/articles/homebuyers-stressed-amid-stretched-budgets-fraud-concerns/
- Redfin terms of use: https://www.redfin.com/about/terms-of-use
- PA Seller Disclosure Law, 68 Pa.C.S. §7301 and following; PA Homestead: https://dced.pa.gov/local-government/property-tax-relief-homestead-exclusion/
- MD county tax rates FY2026: https://dls.maryland.gov/pubs/prod/NoPblTabPDF/2026CountyLocalTaxRates.pdf
- NC Form 2-T, 2026 revisions: https://www.ncrealtors.org/wp-content/uploads/markedup0726-2-T.pdf
- Census Geocoder: https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html
- FCC BDC and the CostQuest fabric license: https://help.bdc.fcc.gov/hc/en-us/articles/10419121200923
- HUD letter on crime and school data, 2026-04-24: https://www.hud.gov/sites/default/files/hudclips/documents/AS-Trainor's-DCL-on-Neighborhood-Crime-Data-and-School-Quality.pdf
- Bright MLS direct data access: https://brightmls.com/directdataaccess
- Canopy MLS data licensing: https://go.canopymls.com/data
- PA broker definition, 63 P.S. §455.201; MD BOP §17-101: https://mgaleg.maryland.gov/2026RS/Statute_Web/gbo/17-101.pdf; NC G.S. 93A-2: https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/BySection/Chapter_93A/GS_93A-2.pdf
- CFPA covered persons, 12 U.S.C. §5481: https://www.law.cornell.edu/uscode/text/12/5481
