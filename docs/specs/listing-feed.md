# Listing feed

| | |
| --- | --- |
| **Status** | Proposed. Approval precedes code; no spending or activation. |
| **Spec path** | `docs/specs/listing-feed.md` |
| **Tracking** | [RLT-19](https://linear.app/jongodb/issue/RLT-19), P3 MLS; RLT-81–84 |
| **Depends on** | [Product vision](product-vision.md); [CORE](deal-model.md) RLT-34 and RLT-35; [RULES](state-rules.md) RLT-36, RLT-104 and RLT-37; [PROP](property-facts.md) RLT-54; [CI](ci-hardening.md) RLT-30 and RLT-32; [TRUST](data-rights.md) RLT-70, RLT-71 and RLT-122; LEGAL RLT-18 |
| **Amends** | [Shared search](shared-search.md): Phase 2 adapter, definitive absence fallback, unit-aware duplicate checks and bathroom mapping. [Buyer brief](buyer-brief.md): no-unit confirmation and sourced facts. [Home list](home-list.md): candidate-by-candidate container admission. [Gallery](listing-gallery.md): licensed media and suppression. [Property facts](property-facts.md): identifying-panel mask in RLT-82d. |

## Problem and decisions

P3 replaces covered link reads with Bright, adds Canopy next, evaluates aggregators and supplies missing pre-beta safeguards.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Bright direct first, Grid for Canopy, Trestle evaluated next. | Follow the roadmap. |
| Ship disabled with separate rights for display, media, export and AI. | A key proves access, not permitted use. |
| Keep the existing home and store licensed values separately. | Preserve household work after withdrawal. |
| Definitive absence keeps link reads; unresolved identity stays manual-only; containers check each candidate. | Bright prohibits replacing supplied data, not reading uncovered homes. |
| Match exact MLS identity and unit-aware address. | Another unit or relisting is a different listing. |
| Three daily jobs, serving timers, focus and navigation revalidation; no polling. | Meet twelve hours without waking idle Neon compute. |
| Copy no listing-photo bytes. | Preserve the pre-beta mitigation. |
| Consume CI RLT-30 and RLT-32 as hard dependencies. | CI owns limits, sparse patches and receipts. |
| Offer Bright synthetic compliance access, never real household access. | Protect Principle 1. |
| Export the household's pasted link. | The link is household data. |
| Send no feed data to AI in RLT-82. | Require ZDR and written permission. |

Audit base **`9f090e8`**, checked **2026-11-12**. Consume existing CORE roles and entities, RULES packs, PROP facts and [PA](state-pa.md), [MD](state-md.md) and [NC](state-nc.md) data. No state code or Deal creation from listing status.

[PLAN](plan.md) owns confirmed intake; RLT-44 at **`419d96c`** binds it to home and address key. Refresh writes no new `plan_events` kind. [COST](cash-to-close.md) owns purchase confirmation; [OFFER](offer-options.md) owns public-record comps and excludes DOM and listing history today. [DEAL](deal-timeline.md), [DOCS](documents.md) and [ROOM](deal-room.md) own evidence, reading and professional scope. [NOTIFY](notifications.md) receives no raw listings. TRUST owns data rights; LEGAL RLT-18 decides brokerage and the non-transacting fallback.

## Licensing routes

Sources checked **2026-11-12**; undated means no stated publication date. Recheck before signature. Private agreements and members-only forms stay outside the repo.

[NAR Policy 7.58](https://www.nar.realtor/handbook-on-multiple-listing-policy/advertising-print-and-electronic-section-1-internet-data-exchange-idx-policy-policy-statement-7-58) requires login. The public [2025 Handbook](https://www.nar.realtor/sites/default/files/2025-05/PDF-HMLP-2025-Handbook-on-Multiple-Listing-Policy-2025-05-30.pdf), model rules 18.2.5 and 18.2.7, establishes the 12-hour update and participant-branding baseline. Signed MLS terms govern use.

### Bright — RLT-81

Target Maryland and southeastern and central Pennsylvania; record actual licensed exclusions. [Direct access](https://www.brightmls.com/directdataaccess), undated, accepts company Data Provisioner applications. Subscriber IDX needs broker approval. Standard review is **2–4 weeks**, with separate agreement and use-specific fees. Its AI FAQ disallows assistants and requires express approval for third-party LLM processing. No-training alone permits no inference.

[Rules effective July 22, 2026](https://image.m.brightmls.com/lib/fe2b11747364047b741278/m/1/f31c3aee-aba8-446d-9472-d47d387185c7.pdf), linked from [Bright's rules page](https://www.brightmls.com/rules-and-regulations), require:

| Rule | Obligation |
| --- | --- |
| Appendix F | License consumer search and analysis. Advertising requires active residential marketing; office-management licensing covers CRMs. Neither establishes agent-free eligibility. Obtain approved combined or custom scope through LEGAL. |
| F(A)(5); 2.1.2; G(A)(1) | F(A)(5) bans training and derivative works under default terms. Rule 2.1.2 requires separate analytics and AI licensing. Display rights exclude unrelated development and processing. Obtain explicit fixture and output rights; Principle 9 always forbids training. |
| F(D)(2) | Bright requires direct access to all user areas. Offer a synthetic compliance household covering role views, never a real one; obtain written acceptance. |
| G(A)(3), including (a) | Refresh within **12 hours**; delete removed content, media and links. Users accept scraping and commercial-use prohibitions supplied by LEGAL RLT-18. Record acceptance version before display. |
| G(C)(i) through G(C)(v) | Show firm, agent, supplied broker contacts, advertiser, source, copyright and update time. Give personal-use and accuracy disclosures, all required media, source labels and a mixed-source filter. Obey non-display flags and remove added content within **48 hours** of written instructions. G(C)(iv)(a)(ii) requires a removal contact; publish the approved policy email. |
| G(A)(2) | Resolve required monitoring code against privacy principles before activation. |

The PDF establishes flag compliance, **not a seller-field list**. The [April 21, 2026 notice](https://www.brightmls.com/article/this-summer-updated-rules-add-flexibility-to-your-workflow) announces price suppression and all photos except one exterior. The [October 7 policy update](https://www.brightmls.com/policyupdate), effective **October 20, 2026**, names individual photos, price history, price details and features, at seller direction.

Address, DOM and comment controls are **reported only by press; confirm in writing**. [Inman, July 9](https://www.inman.com/2026/07/09/bright-mls-will-let-sellers-suppress-prices-addresses-from-portals/) is context, not a field contract. Defensive handling below activates only for confirmed controls; obtain actual licensed field names.

The [API FAQ](https://developer.brightmls.com/brightreso/default/faq), modified **March 19, 2026**, loads in a browser and confirms stable ListingKey, mutable ListingID, image-URL storage, **150 photos**, fees and twelve-hour refresh. [API overview](https://brightmls.portal.swaggerhub.com/brightreso/default/overview) documents OAuth; exposed metadata confers no field rights. RLT-81 records application receipt, signed scope, media package and written decisions. Filing, signature, spending and activation remain separate actions.

### Canopy — RLT-83

[Data licensing](https://go.canopymls.com/data/), undated, confirms **$1,000 setup and $1,200 quarterly**, board approval, and non-participant plus Grid agreements. Non-core products receive listings **on an opt-in basis**. AVMs are approved only for participants and subscribers; none ships here. Participant IDX, VOW and back-office feeds cost **$500 setup and $100 monthly** with participant authorization. The free framed Matrix tool is no non-participant API; IDX and VOW favor brokerage branding.

The [2025 non-participant agreement](https://apps.carolinarealtors.com/files/CanopyMLSNonParticipantLicenseAgreement.pdf) limits customers to participants and subscribers and use to approved Exhibit A, including images and reviewed displays. Section **11(c)** requires return and removal within **10 days** of termination and an executive affidavit confirming destruction and disabled access. There is no express AI grant. Obtain board-approved agent-free household and processor scope; resolve standard and Grid terms before signature.

[Rules revised August 28, 2025](https://brokerrelations.canopyrealtors.com/mls-compliance-training/rules-regulations/) impose twelve-hour refresh, withholding, attribution, contacts and other-source labels. Obtain the non-participant display package rather than assume participant rules suffice. Target Charlotte and Lake Norman, not statewide NC. Resolve Grid media separately below.

### Aggregators — RLT-84

Neither distributor grants national rights. Keep MLS, license and transport identities separate.

| Question | MLS Grid | Cotality Trestle |
| --- | --- | --- |
| Coverage and product | Normalized RESO replication. [Source list](https://docs.mlsgrid.com/api-documentation/api-version-2.0): Canopy, MRED, Northstar and Stellar among others; Canopy reports 30+ Grid MLSs. IDX, VOW, back-office and approved custom uses. | [Product page](https://www.cotality.com/products/trestle): **105 MLSs**, a provider claim. [2025 guide v3](https://trestle.corelogic.com/Content/Trestle%20for%20Technology%20Providers%20Release%20v3.pdf), page 7: IDX, IDX Plus, VOW, Statistics. Obtain a dated target roster including West Penn; assume no Bright or Canopy entitlement. |
| Applicant and fees | [FAQ](https://www.mlsgrid.com/faq), undated: each MLS's participatory rights govern, all accessing parties sign, custom approval stays local. Grid collects MLS fees without a second Grid license fee; confirm support and custom charges. | Brokers and vendors register products, then seek licensed connections. Registration grants no broker rights. Monthly transport varies by feed and connection, plus MLS fees; free to MLSs is not free to Realti. No public quote for this scope. |
| Display and disposal | [Master agreement](https://www.mlsgrid.com/s/MLS-GRID-Data-License-Agreement.pdf), undated, limits selected uses; §X requires immediate stop and destruction with evidence within **10 days**. [IDX rules, September 17, 2026](https://www.mlsgrid.com/s/MLS-Grid-IDX-Rules.pdf), require attribution and **12-hour** refresh. Local terms may be stricter. | Connection contracts control attribution, statuses, refresh, media, retention, export and destruction. Obtain the actual terms; marketing grants none. Retain this spec's twelve-hour ceiling. |
| AI | [AI addendum](https://www.mlsgrid.com/s/MLS-Grid-AI-Use-Addendum.pdf), undated: restricted IDX and VOW responses and own-business marketing, not automatic custom-license permission. Query-only retention; persistent embeddings and retrieval indexes count as training. | [MCP announcement, October 19, 2026](https://www.cotality.com/resources/cotality-launches-trestle-mcp-connecting-ai-to-trusted-governed-mls-data), describes approved connections, not no-retention rights. Obtain MLS and processor permission; no MCP integration here. |
| Onboarding | Vendor setup, signatures, MLS approval, credentials. No public SLA. Planning estimate **4–8 weeks**, including Canopy board review. | Product setup, per-MLS contract, approval, provisioning. No public SLA. Planning estimate **2–6 weeks** for an initial market. |

Recommendation: Bright direct, Grid for Canopy, Trestle next for national coverage and quote evaluation. Grid fits Canopy's required route; Trestle's advertised reach warrants evaluation rather than another direct MLS integration. No paid national contract is selected. RLT-84 adds dated quotes and coverage; estimates are not promises. Bridge is excluded; [Zillow's August 2, 2016 announcement](https://investors.zillowgroup.com/news-and-events/news/news-details/2016/Zillow-Group-Acquires-Bridge-Interactive-Group/default.aspx) verifies ownership.

### Written activation record

Reviewed profiles record license, MLS, transport, exact API origin, contract version, dates, audiences, environments, allowed fields and uses, display and media package, suppression mapping, quotas, refresh and disposal terms. AI and export default to false. Material changes suspend affected use.

Before signing, confirm agent-free eligibility through LEGAL; collaboration and mixed sources; both domains; fixture rights; fees; seller controls; browser galleries; processors and output rights; exports; and live, derived and backup disposal. Bright must accept synthetic access and LEGAL's accepted terms must prohibit scraping and commercial use. Monitoring must fit privacy principles.

## One saved home and one current source

### Adapter and admission

`lib/feed/ListingFeedAdapter` is server-only: `bright_direct`, then `mls_grid`. It accepts MLS identity, never a portal URL or client-selected API origin. Validate keys and OData literals. Requests, redirects and next links stay on exact approved HTTPS origins. Credentials remain server-side; use `cache: 'no-store'`. Missing feed keys make zero feed requests.

| Interface | Contract |
| --- | --- |
| `resolve(identity)` | Verify scoped ListingKey or MLS plus ListingId against exact address. Return matched, definitive no-record, ambiguous, incomplete, withheld, unavailable or disabled. |
| `getByListingKey(key)` | Current permitted listing or null, distinct from transport failure. Bound null never triggers portal fallback. Unbound null proves no-record only after complete authoritative discovery and a deny check. |
| `readChanges(cursor)` | Restartable pages including removal signals. Empty deltas validate unchanged records only under documented complete change and deletion guarantees; otherwise reconcile by key or full scan. |
| `FeedListing` | Allow only identity, comparison facts, status, modification time, attribution, mandated contacts and links, permissions and permitted media descriptors. Exclude remarks, people details, roster, access instructions and unknown fields. |

Use shared-search status and HOA maps; missing is unknown, not zero or false. Never copy PublicRemarks into summary or ingest PrivateRemarks. Unknown mapping or permission denies the listing. Amend the bathroom mapper: full count plus half the half-bath count supplies `baths` only when both are known and nonnegative. Integer-only totals show **Reported bathroom count** and do not score fractional baths.

Admission authenticates actor and search, scopes the home and checks URL identity against bindings; typed input cannot override conflicts.

| Result | Behavior |
| --- | --- |
| Exact permitted match | Automatically bind the same home; stop portal facts and photos, including queued backfill. Show **From Bright MLS** or **From Canopy MLS via MLS Grid**, match method and time. |
| Definitive no-record, even inside Bright's area | Keep the permitted link read and **Read from the link** label. Complete fresh discovery with no denial establishes absence. |
| Outside active coverage | Keep existing limited link and manual paths, with site and read time; unknown legacy time is **Not on file**. |
| Ambiguous or incomplete identity | Save manually: **MLS match: Not on file · Check the address or MLS number with your agent.** Never choose newest. Buyer and partner may provide a server-verified MLS number hint. |
| ID contradicts address | Do not bind: **Listing match: Not on file · Check the address and MLS number with your agent.** |
| Bound, withheld or denied | No portal replacement or recovery, including during outage or disappearance. Show the missing-data reason. |
| Unavailable or disabled feed, unbound complete identity | Keep permitted link reads without claiming a successful MLS lookup. Site and denial policy still applies. All keys absent leaves existing link and manual paths usable. |
| Later match | Switch the same home: **Listing source updated to Bright MLS. Your household's work is still here.** Re-score without changing brief, intake or mail. |

Definitive unbound absence amends Phase 2’s null rule under G(A)(1)(c); bound null never permits replacement. Containers remain available: count their request under CI, extract candidate URLs and check each by this policy. Ignore embedded facts and media for bound or denied candidates. An active feed never creates a container-wide refusal.

Coverage and opt-ins are profile data. Denial precedes Bright then Canopy priority; cross-MLS ambiguity needs a verified hint. Discover existing homes at activation. Preserve UUID, URL and all household work, uploads and Plan and Deal links.

### Identity and household choices

ListingKey is immutable within license and MLS; ListingId can change. Portal IDs are not MLS IDs. Normalize case, Unicode whitespace, punctuation, standard suffixes, directions and ZIP+4. Pin Street and St, Road and Rd, Avenue and Ave, and compass equivalences. Preserve ranges, number suffixes, unit alphanumerics, leading zeroes and unknown tokens. Address matching requires street, number, state, ZIP5 and unit identity; cities agree when both supplied. Parcel and Census point only corroborate.

Unit state is unknown, none or named. Parse Apt, Unit and #. When absent, offer an unchecked **This home has no unit number** on add and edit under existing authority; manual save needs no confirmation. Store unit, actor, date and address key on the binding for deferred discovery. Reject conflicting assertions. Legacy absence remains unknown. Address or confirmation edits invalidate assertion and binding and increment revision. New matches require complete identity even with an ID hint; established unchanged bindings may revalidate by key after address withholding.

Amend shared-search's save and import duplicate check: distinct units differ and unknown unit proves no postal duplicate. Keep URL and site-ID duplicate guards; no fuzzy or AI matching. A changed public ListingId can retain a binding; an unrelated address cannot.

One projection guards lists, scores, detail, switcher, offer thumbnails and previews. Legacy `source` and immutable `source_url` keep pasted-link identity. Precedence: denial, explicit household choice, fresh feed value, then link-derived value on unbound homes. Missing bound values never revive portals.

Consume [CI RLT-32](ci-hardening.md#rlt-32-patch-intent-row-locking-truthful-provenance) without changing its sparse patches, provenance, receipts or rollout. Unrelated edits cannot copy overlays into household columns. Preserve historical bytes and label uncertain origins **Origin not on file**.

Nullable `homes.listing_field_choices` uses CI scalar keys and `traits.<key>`, with `feed`, `manual_value` or `manual_clear`, evidence date and nullable recorder. Absent preserves legacy behavior; `feed` ignores old bytes even during outage; manual clear remains unknown. **Use listing value** writes a choice, not licensed bytes. Intentional edits atomically write choice and CI provenance. Label known household entries truthfully and show permitted feed comparison separately.

Rights envelopes carry source, evidence dates, license generation and persistence, export and AI capabilities. COST, OFFER and draft-offer writers reject feed-origin selections and prefills. Manual, professional and document entries remain; retained licensed inputs need an owning-spec amendment.

Stored address remains CORE, PROP and PLAN identity. Material correction uses existing edit and RLT-54 invalidation; harmless feed formatting changes no geography. MLS claims never become confirmed intake, municipality, school assignment or purchase assumptions.

## Display and seller controls

Facts show source, **As of <source modification time and zone>**, and **Checked <complete validation time and zone>**. Use labeled UTC if zone is unknown. Fetch time cannot replace source time. Missing required timestamp, firm or attribution denies display. Missing facts say **Not on file · Ask your agent**, never zero or Active.

Bright displays **Property information provided by Bright MLS**, **© <year> Bright MLS**, firm and approved advertiser disclosure. Detail adds agent and supplied broker contacts. Copy: **For personal, noncommercial use. Scraping is prohibited. These facts may be inaccurate or out of date; a home may already be under contract, sold or unavailable. Check with the listing agent or your own agent.** Canopy uses its approved logo, Grid credit and disclaimer. Never imply Realti or the invited agent is the listing broker.

Attribute adjacent values; cards name the firm and link to disclosures. Mixed lists add **Listing source: All saved homes / MLS / Links and household entries** and **This is your saved-home list; other listings are excluded.** Household and PROP facts retain adjacent sources. No public listing pages or new access.

Decode confirmed permissions first. Suppressed facts cannot score, sort, produce ratios, reach AI or export. Delete licensed and derived copies; no household, portal, public-record or other-feed fallback. Show **Not on file · Contact listing agent for additional information.** Preserve independent contracts and private transaction records under their own guards.

| Confirmed control | Remove or mask |
| --- | --- |
| Price, price history or feature | The field, ratios, badges, comparisons, scores and licensed history derived from it. No substitute estimate. |
| Photos | Excluded cover, slides and counts. For all-but-one suppression, show only the designated exterior. |
| Address, if confirmed in writing | Street, unit, coordinates, links, alt text and identifying filters. Use **Saved home · Address not on file**, opaque routes and server-only pasted URL on display. Export still keeps the link. |
| DOM or comments, if confirmed in writing | Metrics or listing conversation and new comments. Show **Listing comments unavailable · Ask your agent**. Private notes retain guards unless explicitly covered. |

**PROP amendment in RLT-82d:** confirmed address suppression also masks identifying property panels on that listing. Test the mask with normal PROP visibility. Do not change independent catalogs, fact ownership, resolution, signed evidence or household export.

Status map: Active → active; ActiveUnderContract → contingent; Pending → pending; Closed → sold while licensed. Withdrawn, Canceled, Expired and Hold → off_market with **Not currently marketed in this feed · Ask your agent**. ComingSoon and unknown retain permitted source text but unknown comparison status. None creates a Deal or deletes the home; no licensed sold-price comps are retained. A bound tombstone or missing record erases licensed content and shows **Listing data: Not on file · Ask your agent for current information.** Relistings rematch.

### Durable removals

`listing_data_denials` records selector, origin, field set, generation, effective and clearance times and private request reference. Select by scoped MLS key, canonical-URL HMAC, verified property-and-unit HMAC or home UUID. CI field keys plus address, photos, price_history, comments and listing_all define masks. Denial survives snapshot deletion and wins over all choices.

Only explicit admin clearance with verification evidence clears owner or legal denial; authoritative provider updates clear only provider denial. Redact index fields too. Retain only licensed compliance markers, otherwise pause the source. HMACs are domain-separated and versioned; rotation pauses reads until controls are rebuilt. Active denials last until clearance, then 35 days. TRUST removes household associations without reconstructing them.

A narrow admin command uses existing owner identity, origin checks, actual-admin attribution and Plan-first locks. Commit denial before removal; grant no membership or arbitrary document access. Extend internal removal services so offer history cannot prevent takedown. Before byte deletion, persist `listing_data_disposals` reference, locator and lease. Reuse TRUST and DOCS reference checks and retries. Missing keys keep disposal pending and display denied. Distinguish physical completion; verified Bright instructions have a **48-hour** deadline including weekends. LEGAL resolves disputes while display stays denied.

### Photos

No photo bytes in storage, proxies, optimization, export or AI. Use plain browser images with no-referrer. URLs carry retention duties; household uploads stay distinct. Uncovered portal galleries keep existing hosts and 100-photo cap.

Separate Bright descriptors preserve all **150** permitted photos, order, watermarks and links; do not truncate into the old 100-element CHECK. Cards send 12 and See all; detail exposes the full gallery. Exact approved hosts and CSP, credit per slide, written browser rights and browser proof are required. Realti cannot use the site-wide no-photo or no-link exemption. Rejected required media makes that listing unavailable.

[Grid MediaURL](https://docs.mlsgrid.com/api-documentation/api-version-2.0#media) is download-only, not hotlinkable. Do neither. Canopy needs approved browser delivery or written no-photo display permission; portal photos cannot fill a bound home's gap. Resolve through RLT-81 and RLT-83.

## Storage and refresh

Use strict schemas, UTC times and indexed foreign keys. Store no raw response, HTML, description, prompt or photo bytes.

| Store | Contract |
| --- | --- |
| `listing_feed_bindings` | Home primary key and search foreign key cascade. Retain licensed identity, address and unit confirmation, attribution, match state, attempt times and revision until household deletion or license purge. |
| `listing_feed_values` | One current snapshot per home, no history: facts, attribution, permissions, links, media, source time, validation, serve-until and rights generation. Maximum **128 KiB and 150 photos**. Replace atomically, remove absent fields, deny expired rows and dispose next run. |
| `listing_feed_state` | Fixed license, rights generation, pause, cursors, reconciliation, success, retry, lease and safe counters. No secrets or content. Minimal retired records last 35 days; unfinished disposal retains necessary references. |
| `listing_feed_index` | Replication catalog keyed by license, MLS and ListingKey: ListingId, address, unit, status, permissions and times. No household associations, media or remarks. Remove withheld fields and withdrawn records; purge at termination. |
| Household choices and removal stores | Nullable choices above; CI owns field provenance. Denials, requests, report limits and disposal jobs below register all references and recorder erasure with TRUST. |

Feed stores have a **100 MiB cap including indexes**, subject to measured shared-Neon headroom. Refuse new admission before the cap; never evict household data or auto-upgrade.

Bright uses approved identity queries and documented change or reconciliation methods. Grid requires replication, not arbitrary address search. Bootstrap the minimal index before serving. Queries name one originating system; apply `MlgCanView=false` changes and both `MlgCanUse` and signed use restrictions. Commit pages before cursors. Replay overlap, deduplicate key and timestamp ties, and replace absent fields. Only complete authoritative scans permit missing-record sweeps; partial pages prove no absence. Revalidate saved keys between scans.

**Canopy bootstrap is unlikely to fit twenty 100-record requests per run**: at most 2,000 records before time and byte limits. RLT-83 must measure bootstrap, changes, removals and reconciliation against the shortest contractual ceiling. Keep it disabled if proof fails; obtain an approved capacity plan instead of inventing filters or caching unrestricted payloads.

### Scheduler and serving

[Vercel limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), updated **July 15, 2026**, allow 100 daily jobs per project on Hobby with up-to-an-hour variation. Add separate `crons` entries:

| Path | UTC expression |
| --- | --- |
| `/api/cron/listing-feed/00` | `0 0 * * *` |
| `/api/cron/listing-feed/08` | `0 8 * * *` |
| `/api/cron/listing-feed/16` | `0 16 * * *` |

Preserve NOTIFY noon and TRUST 13:00. Validate slots and call one worker. Normally runs are under nine hours apart plus runtime; delivery is not guaranteed. [Cron management](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) documents missed, duplicate and overlapping calls with no retry. As [NOTIFY explains](notifications.md), beta Schedules can run on Preview; production-only Cron preserves one worker. Revisit at GA. Add no queue, external scheduler, recursion or Actions schedule.

Worker limits: `maxDuration=300`, **240-second budget**, **330-second generation-checked lease**, **20 sequential HTTP attempts**, ten seconds each, pages of **100 records or 4 MiB**. Constant-time verify CRON_SECRET, selected production project and origin, and `VERCEL_ENV=production`. HEAD and Preview cannot dispatch. No network under domain locks. CAS checks lease, rights, binding and address revisions; fenced or deleted homes cannot revive.

Save may try one bounded match then persist pending work; it never waits for bootstrap. Prioritize removal, existing freshness, then new matches. Advance complete-cycle time only after eligible work finishes. Admit at most **100 bound homes across both apps**; household duplicates count separately. Capacity refusal keeps manual save: **Licensed listing lookup unavailable · Ask your agent**.

429 uses Retry-After, minimum fifteen minutes; timeout and 5xx also defer fifteen minutes without inline retry. Three failures pause until next slot or owner retry; 401 and 403 pause the license for investigation. Partial work freshens only touched records.

C is the smaller of twelve hours and contract ceiling. Serve-until is the earliest of snapshot validation plus C, last complete cycle plus C, and license expiry. Check it with rights, binding, denials and TRUST fences. Partial cycles cannot reopen the license-wide gate. If this schedule cannot meet C, approve another first.

Responses carry serve-until; client timers hide facts, derived scores and media at that instant. Revalidate on focus and navigation. **No polling or heartbeat**, persistent cache or offline copies. Revocation affects subsequent server responses; already-delivered views clear on timer or next focus or navigation. Bytes cannot be recalled. The license must accept that limit.

[Neon Free](https://neon.com/docs/introduction/plans), updated **November 12, 2026**, includes **100 CU-hours monthly per project** and suspends after **five idle minutes**. Exhaustion stops compute until next billing period unless upgraded. Both apps share that allowance; idle pages must not wake it.

Stale copy: **Listing data is out of date · Current facts are Not on file. Ask your agent.** Owner health shows age, lag, purge counts and errors, never addresses. Warn at the earlier of ten hours and five-sixths of C; close at C. Hiding stale data does not satisfy refresh duties. Owner retries the worker or suspends and purges. Prove capacity, missed and duplicate runs, and cleanup before activation.

### Erasure and export

| Trigger | Action |
| --- | --- |
| Permitted home removal | Keep existing deletion restrictions. Atomically fence binding, invalidate export generation and delete home feed rows. Late results lose CAS; catalog cannot reconstruct associations. |
| Search or account deletion | Apply TRUST fences, seven-day grace, RLT-71 erasure and recorder scrubbing. Suspended scopes get no refresh writes or AI. Disposal needs no feed credential. |
| Field or listing withdrawal | Deny, erase licensed and derived copies, and invalidate exports with permission generation. Old DTOs, gallery fallbacks and ZIP snapshots cannot bypass server guards. |
| License ends | Increment rights generation and stop both apps immediately. Purge snapshots, catalog, export snapshots and derivatives within the shortest signed deadline, without API credentials. Grid and Canopy's ten days are no serving grace; record certification evidence. |
| Rollback | Disable serving first; retain compatible denial and purge workers until disposal completes. No rollback build may ignore source or TRUST fences. Keep additive tables. |

RLT-70 exports permitted household records and **always the household's pasted URL as a link**, even if hidden on listing display. Exclude licensed values, media URLs, photos, contacts and catalog by default. Use **Not included · Source export permission not on file · Ask your agent for a permitted copy**. Permitted source identity and dates can remain. Explicit export rights enable only an allowlist; no refetch or catalog dump. Save cannot convert feed values into household data; independent contract terms remain household records.

Invalidate at TRUST capture, Ready, each file and final directory; purge stored snapshots too. **RLT-122 is a hard dependency** for disposal, receipts, backup inventory and restore replay. Restored content stays denied until replay. Sign only with written acceptance of backup expiry and restore controls or an approved alternative; promise no unsupported physical-backup erasure.

## AI boundary

RLT-82 sends **no feed data to a provider**. Brief scoring stays deterministic; DOCS and OFFER retain consent, legal and spend gates. Stored readings, options, explanations, shares and drafts stay feed-free.

Later inference requires an owning-spec amendment, written source and processor permission, a default-false license capability and RULES' **`gateway_zdr` or `anthropic_zdr`** route. Apply [DOCS ZDR checks](documents.md#privacy-cost-and-off-states) for model, upstream, credentials and retention evidence. No fallback, BYOK, prompt cache, tools or payload traces.

Future answer-time context contains only necessary property facts. Recheck authorization, rights, freshness and suppression before transmission and publication. Retention, sharing and export need separate rights. Cite evidence dates and sources with **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Missing permission shows **Licensed listing context: Not on file · Ask your agent** without blocking independent features.

No feed content enters RULES drafting, training, fine-tuning, model testing, embeddings, persistent AI retrieval, cross-household context, feedback, logs, Sentry or analytics. Sentinel tests enforce exclusion; telemetry has only fixed codes, durations and safe IDs. Treat responses as data. The index is no AI corpus. Licensed sold comps remain an open item for OFFER and later licensing, with no implementation here.

## Pre-beta mitigations and takedown

| Mitigation | Audit and delivery |
| --- | --- |
| Persistent member limit | Missing in listing code. **CI RLT-30 is a hard dependency**; 82a consumes its helper, never creates its store or receipts. |
| Site switch | Missing. Existing fetch identifies Realti, permits three hosts, bounds redirects, eight seconds and 1.5 MB, and never bypasses blocks. 82a adds shared controls. |
| No photo copies | Present: plain browser no-referrer images, stored URLs and 100-photo CHECK. 82a and 82d guard cover and gallery fallback. |
| Published removal | Missing; offer history can block home deletion. 82a adds targeted controls, form, contact and queue. Publication depends on LEGAL and **RLT-122**. |
| Licensed replacement | Missing. 82b through 82d plus signed RLT-81 rights deliver it. Disabled code is insufficient for beta. |

CI admission covers preview, re-read, containers, candidate pages and backfill. Check source policy first. Every admitted attempt counts, including failure; policy denial does not. Keep **30 per hour, 100 per day**, three home reads per import and twelve backfill candidates. Limit or storage failure stops outbound reads, preserving work and manual links. CI owns concurrency proof in disposable Postgres; PGlite is not distributed-lock proof.

`listing_site_controls` has fixed site key, read and display booleans, revision and time. New or absent rows deny until enabled. Read-off stops reads; display-off also masks automated facts and media. Recheck before late receipts, writes and responses. Consume **RLT-32's receipt contract unchanged**. Verified denials prevent alternate-URL re-import; covered uncertain legacy content is masked without relabeling household work. Admin audit retains safe IDs, dates and reasons.

**RLT-82a-1, read switch (added 2026-11-28).** 82a ships as three PRs: **82a-1** the read switch, **82a-2** display-off masking and no-copy proof, **82a-3** the removal-request form and queue.
- **Table:** `listing_site_controls` has `site_key` (zillow, redfin, realtor), `read_enabled`, `display_enabled`, `revision`, a `reason` of up to 200 characters, and `updated_at`.
- **Rollout:** the owner-applied `scripts/apply-listing-site-controls-schema.ts` seeds all three sites **on**, so applying it changes nothing. It must run **before** the code deploys, because a missing table or row denies.
- **Owner switch:** `scripts/listing-site-control.ts <site> --read on|off [--reason …] [--apply]`. It's a dry run by default and bumps `revision`.
- **Where it's checked:** `readForMember` checks the switch before reserving a read unit, so a denial makes no request and costs nothing. It checks again after the fetch, and a page read while the switch went off is discarded.
- **What the member sees:** the link is kept. The address comes from the link where possible, and no gallery is stored, so the home stays a Get listing photos candidate. Backfill doesn't count such homes as tried. Bulk import keeps reading the other sites.
- **Copy:** "Realti isn't reading <Site> links right now. You can still enter the facts yourself." When the address comes from the link, it adds "The address is from the link."
- **Not in 82a-1:** display-off. 82a-2 enforces it.

**RLT-82a-2, display-off for listing media (added 2026-11-28).**
- **What's hidden:** while a site's `display_enabled` is off, its listing cover and gallery disappear everywhere they appear: homes list cards and photo counts, home detail and the viewer, search switcher cards, offer thumbnails, and the iPhone API. Every one of those goes through `listingImageUrl` and `listingPhotoUrls` in `lib/homes/dto.ts`, which read the set once per request. A missing row or an unreadable store hides the site.
- **What's kept:** household uploads show as usual. Stored URLs are kept, so turning display back on restores the photos.
- **Fresh reads and saves:** a fresh read returns no photos. `saveHome` and Edit facts › Read again store no listing media for that site, leaving the gallery unread (`null`), so the home stays a Get listing photos candidate. Backfill skips such homes and doesn't count them as tried.
- **Owner switch:** `scripts/listing-site-control.ts <site> --display on|off` sets it.
- **No-copy proof:** `tests/hardening/listing-photo-no-copy.test.ts` shows that:
  - listing photo hosts appear only in the allowlist, the URL rewriter, the CSP and E2E fixtures;
  - Next's image optimizer has no remote hosts, and nothing uses `next/image`;
  - only household uploads write photo bytes;
  - a read, a save and a backfill request only the listing page.

**RLT-82a-2b, display-off for listing-origin facts (added 2026-11-28).**
- **What's hidden:** while a site's display is off, any fact whose RLT-32 `field_provenance` is `listing` (scalar columns and `traits.<key>`) shows and scores as not on file. The mask is `maskListingFacts` in `lib/homes/dto.ts`, and it applies to home detail, the iPhone home detail (which builds on it), the homes list (card fields, fit, piles, sort and filters), the Brief criteria counts, and the offers list price.
- **What stays:** the address (identity), household entries (`user`), and facts with no origin on file. With `LISTING_PROVENANCE_ENABLED` off, every fact is recorded as `user`, so nothing is hidden.
- **Fresh reads:** a fresh read brings in only the address, so a preview, an import or a re-read stores no listing facts.
- **Edit facts:** it posts only the changed fields, so a hidden value and its origin are never cleared by a save. Nothing stored changes, and turning display back on restores the facts.
**RLT-82a-2c, planning inputs and copy (added 2026-11-28; Jon, Q380: A1 and B1).**
- **A1, the rule:** while a site's display is off, a listing-origin fact is **not on file** for Plan, cash to close, deal creation, reminders and warnings, and property-facts context. Household values are unaffected.
- **A1, what the code does:** a trace on 2026-11-28 found that none of those readers consumes a listing fact. They use the household's intake answers (`toRulesFacts`) and the home's address and Census geography only. So the rule already holds.
- **A1, the guard:** `tests/hardening/listing-facts-planning-guard.test.ts` fails if any of those modules starts reading a listing fact from a home row. A new reader must take facts through `maskListingFacts` with `listingDisplayOff()`, with a test.
- **B1, copy:** a hidden listing price reads **Not on file · Ask your agent**. A price nobody entered still reads **Price not entered**.
  - `getHome` exposes `hiddenFacts` and `listHomes` exposes `priceHidden`; `PriceText` takes `hidden`.
  - This covers the home page (phone headline and desktop panel), the list card, Offers (in place of "No list price"), and the Add home and Edit facts previews. The masked read sets `priceHidden` when it withheld a price, and Offers gets `listPriceHidden`.
  - **Ask your agent** links to People only when the search has a buyer's agent (not for the agent); the rest of the headline is plain text. "Ask your agent" never wraps apart. Screen readers hear "Not on file. Ask your agent": the middle dot is hidden and a full stop is read instead.
  - The iPhone API shape is unchanged; a native field waits for a `nativeApi` bump.

### Public page

Add an app footer linking **`/listing-data`**, also linked from source disclosures. Publish only after contact configuration, LEGAL and RLT-122 gates. Exact copy:

> **Listing data and removal requests**
>
> Realti is a household homebuying workspace. Some saved-home facts come from a listing link. Photos load from their permitted source; Realti does not copy listing photos into its storage.
>
> Sellers, listing brokers, photographers and other rights holders can use this form or email `<policy contact email>` to report an error or request removal. Include the listing link or MLS name and number, the content involved, your relationship to the listing and a reply email. Send no identification documents, contracts, bank details or sensitive files.
>
> We review reports and may restrict disputed information while checking your authority and the applicable rights. We correct or remove content as required by licensing terms. We cannot change the original listing; ask its broker to correct the MLS record too.
>
> A request gives no access to a household's workspace. We do not disclose who saved a home unless the law requires it. Private documents and purchase records follow their own access and deletion rules.
>
> We use contact details to handle this request. We keep them while it is open and delete them within 30 days after closure. This form is not an emergency service.

Only while a feed profile is active, append to paragraph one: **Other saved-home facts come from a licensed MLS feed.** Render the owner-approved contact as a mailto beside the form too; invent no mailbox. LEGAL RLT-18 supplies statutory contact and DMCA procedure; the form makes no safe-harbor claim.

Labels: **Listing link or MLS name and number**, **What needs correction or removal?**, **Your relationship to the listing**, **Email for this request**. Button: **Send request**. After persistent commit: **Request received. Save this reference: <opaque reference>.** Failure: **We could not save your request. Try again later.** Promise no response SLA.

`listing_data_requests` stores UUID, bounded locator, message up to 4,000 characters, relationship, reply email, status, dates and disposition. No attachments or URL fetching. Submission requires no membership; queue is owner-only. Monitor queue and mailbox daily including weekends, recording email requests in the same workflow.

Limit reports **per listing**: three per rolling day for a client-address HMAC or reply-email HMAC, without charging other listings. New `listing_report_limit_events` uses CI's atomic helper, listing and subject digests and one-day expiry. No raw IP; add a honeypot. Failure denies with retry feedback. No automatic mail or paid spam service.

**RLT-122** owns cleanup within the stated thirty days and restore replay. Register contacts, denials and disposal references in TRUST inventory. Publication requires that worker, retention proof and monitored contact. Unfinished disposal persists until confirmed; completed nonpersonal evidence follows its specified retention.

## Verification and PR plan

Suites name **`docs/specs/listing-feed.md`** and start failing. Use recorded sanitized or synthetic Bright and Grid envelopes, fake clocks and injected fetch. No live Neon, feeds, paid APIs or portals. Licensed fixture capture needs written rights; validate metadata before activation. E2E requires local mode and unset `VERCEL_ENV`; unexpected network fails. Cover each observable contract above, including absence fallback, timers without polling, pasted-link export and no AI transmission. CI owns Postgres concurrency tests.

| PR and dependencies | Changes | First failing spec-named test | Schema | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-81**; LEGAL RLT-18 | Application, eligible scope, controls, media, AI decision, synthetic access and terms. | Owner evidence; no code test. | None. | Approve fees and scope; file, sign and retain evidence privately. |
| **RLT-82a: safeguards**; hard dependencies **CI RLT-30 and RLT-32**, CORE RLT-34; **RLT-122 before publication** | Consume CI; add controls, admin removal, reports, contact and no-copy proof. No CI store or receipt work. | `listing-feed-mitigations.test.ts`: “Disabled site makes no request; uncovered candidates retain CI admission.” Test container, backfill, late receipt and report failure. | New control, denial, report, limiter and disposal tables; TRUST inventory. | Approve copy and monitored contact; publication gates remain. |
| **RLT-82b: adapter**; 82a; CORE **RLT-34 and RLT-35**; RULES **RLT-36, RLT-104 and RLT-37**; PROP **RLT-54**; PLAN RLT-44 | Disabled adapter, Bright transport, Grid fixtures, index, matching, unit-aware duplicates, choices and rights. | `listing-feed-adapter.test.ts`: “Exact unit binds; absence retains link read; ambiguity never guesses.” Test metadata, legacy fields and races. | Feed tables, nullable choices, attribution erasure and legacy-write proof. | Approve DDL; keys need signed testing rights. |
| **RLT-82c: refresh and cleanup**; 82b; hard dependencies **TRUST RLT-70, RLT-71 and RLT-122** | Daily jobs, leases, cursors, reconciliation, deadlines, purge, export and restore. | `listing-feed-refresh.test.ts`: “Missed run hides data at twelve hours; export and restore cannot revive revocation.” | Existing new stores; nullable TRUST linkage only if required. | Select worker identity, secret and duration; rehearse capacity and cleanup. |
| **RLT-82d: display and PROP amendment**; 82b and 82c; PROP RLT-54; TRUST RLT-70 and RLT-71; RLT-81 and LEGAL before activation | Projection, filter, media, attribution, timers, retained-input guards and PROP mask; no AI calls. | `listing-feed-display.test.ts` and `tests/ui/listing-feed.spec.ts`: “Source changes preserve work, suppression holds and export retains pasted link.” Include PROP, roles and viewports. | None. | Approve displays and activation; enable Bright after compatible deployments. |
| **RLT-83**; adapter, worker and LEGAL RLT-18 | Board-approved household scope, Grid agreement, opt-in coverage, media and AI decisions, bootstrap and refresh proof. | Owner evidence and recorded Canopy fixtures. | Generic stores; separate review if metadata requires expansion. | Approve fees, submit, sign and authorize activation after capacity proof. |
| **RLT-84**; RLT-19 and LEGAL RLT-18 | Comparison above, dated roster, quotes, rights and onboarding evidence. | Research evidence. | None. | Request quotes without a billable connection; later integration needs an approved change. |

Tests above live under `tests/listings/`. Generate only new tables and nullable columns with `npm run db:generate`. Owner approves each reviewed one-off applying only new statements before writers deploy. Shared Neon has no migration ledger: never run `db:migrate` or replay history. Retire incompatible writers and rollback targets before provenance, controls or TRUST fences activate. No agent merge or deployment. Beta requires all mitigations, TRUST and Bright live.

## Open questions for the owner

- **Bright fees:** estimate unavailable until quoted; recommend approval before signature or activation.
- **Canopy:** recommend board-approved scope and compliant media before spending; no free non-participant feed; **$5,800 first year, $4,800 thereafter**, before extras and taxes.
- **Aggregators:** recommend Grid for Canopy and quote-only Trestle evaluation; MLS fees and Trestle transport need market quotes. Approved spend: **$0**.
- **Hosting:** recommend **$0 Hobby and Neon Free** only with headroom proof. Ninety 240-second runs mean **six wall-clock hours per 30 days**, separate from [Hobby's four active-CPU hours](https://vercel.com/docs/functions/usage-and-pricing). Quote upgrades separately; [Pro](https://vercel.com/docs/plans/pro-plan) starts at **$20 monthly** plus usage, one deploying seat. Hobby commercial-use eligibility belongs to `private-beta.md`, **RLT-20**.
- **Compliance access:** recommend synthetic-only access accepted in writing through LEGAL under F(D)(2).
- **Privacy:** recommend compatible backup disposal and monitoring; no unsupported irreversible erasure promise.
- **Public process:** recommend exact copy, conditional feed sentence, policy email, open-request plus 30-day retention and daily monitoring including weekends. LEGAL supplies statutory terms; RLT-122 gates publication. No paid mailbox or response SLA.
