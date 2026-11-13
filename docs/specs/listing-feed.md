# Listing feed

| | |
| --- | --- |
| **Status** | Proposed; implementation requires approval. No license, spending or activation is authorized by this spec. |
| **Spec path** | `docs/specs/listing-feed.md` |
| **Tracking** | [RLT-19](https://linear.app/jongodb/issue/RLT-19), P3 MLS; RLT-81–RLT-84 |
| **Depends on** | [Product vision](product-vision.md), Listing data and Principles 8–12; [CORE](deal-model.md) RLT-34/35; [RULES](state-rules.md) RLT-36/104/37; [PROP](property-facts.md) RLT-54; [TRUST](data-rights.md) RLT-70/71; LEGAL RLT-18 |
| **Amends** | [Shared-search Phase 2](shared-search.md#phase-2-feed-adapter-do-not-implement-in-v1): activates its planning seam, replaces the Bridge example and copy-into-home storage proposal with the adapter and reversible overlay below. Extends [buyer brief](buyer-brief.md) and [gallery](listing-gallery.md) only for licensed-source selection and suppression. |

## Problem and decisions

Realti reads individual pasted links and hotlinks their photos. It has no licensed listing source, refresh clock or seller-suppression path. P3 requires Bright live, Canopy next and an aggregator decision, with the missing listing-read safeguards in place before private beta. A license application, an API credential and permission to use AI are separate things.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Bright direct first; Canopy through MLS Grid next; keep Trestle as a later transport option. | Follow the roadmap without coupling the product to one distributor. |
| License-specific rights profiles, disabled by default; no network with missing keys. | API access proves neither display nor AI rights. |
| Match one saved home; preserve its UUID, pasted URL and household work. | A source replacement must not create another home or another workspace. |
| Keep licensed values outside legacy `homes` fields. | Withdrawal must remove licensed content without destroying household edits or requiring old code to understand feed provenance. |
| Exact identity and unit-aware address matching; no fuzzy or AI matching. | A wrong unit is a different home. |
| Three separate daily jobs, eight hours apart, plus a strict 12-hour serving deadline. | Hobby's timing variation makes two daily jobs insufficient; no paid queue is needed. |
| No listing-photo bytes in Realti storage or image optimization. | Preserve the vision's pre-beta mitigation, including for licensed feeds. |
| Feed AI stays off until separately approved in writing; permitted context is query-lived only. | Principle 9 is stricter than a provider's willingness to accept training. |
| Adopt CI's existing limiter design rather than introduce another allowance. | The missing implementation must satisfy one persistent per-member contract. |

### Ownership and current evidence

Audit base **`9f090e8`**, checked **2026-11-12**. Read the five Linear descriptions: acceptance criteria are not evidence of a filed application or signed license.

| Owner | Boundary |
| --- | --- |
| [Buyer brief](buyer-brief.md), [gallery](listing-gallery.md), [shared search](shared-search.md) | Own links, homes, edits, scores and galleries. Replace one home's automated source; no new discovery product or write-back. |
| CORE RLT-34/35; RULES RLT-36/104/37 | Consume Plan/Deal/Step/Participant/Document guards, address-key-aware Census context and state-pack data. Listing status never starts a Deal. |
| [PLAN](plan.md) | Read `feature/rlt-44-household-intake` at **`419d96c`**, matching origin. Its intake alone confirms purchase facts, scoped by home/address key; `plan_events` has a closed vocabulary. Refresh writes neither intake nor new event kinds. |
| PROP RLT-54; [PA](state-pa.md), [MD](state-md.md), [NC](state-nc.md) | Public facts/geography remain independently sourced. MLS tax, water or HOA claims cannot become confirmed public facts or state readiness. |
| [COST](cash-to-close.md), [OFFER](offer-options.md) | Retain explicit purchase-input confirmation. OFFER owns public-record comps and excludes listing history/DOM from options calculation/AI today. |
| [DEAL](deal-timeline.md), [DOCS](documents.md), [ROOM](deal-room.md) | Own signed property/dates, documents, reading and scoped professional access. No listing update rewrites signed evidence or grants. |
| [NOTIFY](notifications.md), TRUST RLT-70/71 | No raw listing content in mail/journals. Register new stores with TRUST export, fences, erasure and restore. |
| [CI](ci-hardening.md), LEGAL RLT-18 | Reuse RLT-30 limits/diagnostic policy. LEGAL decides brokerage requirements and the non-transacting brokerage fallback; this spec does not. |

## Licensing evidence and routes

Primary public sources checked **2026-11-12**. The supplied [NAR Policy 7.58](https://www.nar.realtor/handbook-on-multiple-listing-policy/advertising-print-and-electronic-section-1-internet-data-exchange-idx-policy-policy-statement-7-58) page required login; NAR’s public [IDX explanation](https://www.nar.realtor/about-nar/governing-documents/code-of-ethics/code-comprehension-article-12-display-of-competitors-listings-on-social-media-websites) confirms 12-hour updates and participant control/branding. The specific signed MLS license controls eligibility/use. “Undated” means the source states no publication/effective date; the check date is not an effective date. Recheck at signature and whenever terms change. Do not put private executed agreements, signatures or members-only forms in the repository.

### Bright — RLT-81

Initial target: the vision’s all-Maryland and southeastern/central-Pennsylvania footprint; the signed profile must record actual coverage and exclusions, never infer statewide entitlement from that target.

[Direct access](https://www.brightmls.com/directdataaccess) (undated, browser-rendered) accepts company data-provisioner applications; subscriber IDX needs broker approval. Standard review is **2–4 weeks**, with separate contract/fees. API pricing is quoted by use case. Its current FAQ **does not license AI assistants** and requires express approval before third-party LLM processing. No-training alone does not permit inference.

The primary [Rules Governing Use of Bright's Services, effective July 22, 2026](https://image.m.brightmls.com/lib/fe2b11747364047b741278/m/1/f31c3aee-aba8-446d-9472-d47d387185c7.pdf), linked from [Bright's rules page](https://www.brightmls.com/rules-and-regulations), replaces reliance on the July 9 Inman report:

| Rule | Product consequence |
| --- | --- |
| Appendix F | Consumer search/analysis requires a license. Advertising is for companies actively marketing residential real estate; office-management licenses cover CRMs/transaction tools. A vendor application or back-office credential does not authorize agent-free households. Request an approved combined/custom scope; LEGAL decides eligibility. |
| F(A)(5), G(A)(1) | Default rules prohibit training and derivative works; display rights exclude unrelated processing and software development. Obtain explicit development/fixture, inference and output permissions. Principle 9 always prohibits training. |
| G(A)(3) | Refresh all updates within **12 hours**. Delete content no longer supplied, including media/links. Obtain termination and backup destruction deadlines. |
| G(C)(i–ii) | Show listing firm/agent, supplied broker lead email/phone, controlling advertiser, Bright source/copyright and update time; detail disclosures cover noncommercial use, no scraping, inaccuracies/unavailability. |
| G(C)(iii–v) | Show all supplied photos/links on detail unless the broad no-photos/no-links exemption applies. Label other sources, offer a mixed-source filter, obey non-display instructions and remove added property content within **48 hours** of written broker instructions. |
| G(A)(2) | Bright can require monitoring code by written instruction. Resolve its privacy/vision compatibility before activation; do not install an unspecified tracker. |

[API FAQ](https://brightmls.portal.swaggerhub.com/brightreso/default/faq) (undated; the supplied developer.brightmls.com URL refused access) confirms contracted/fee-bearing access, stable **ListingKey**, mutable **ListingID**, image-URL storage, **150 photos** and 12-hour refresh. [API overview](https://brightmls.portal.swaggerhub.com/brightreso/default/overview) documents OAuth and metadata; exposed metadata confers no field rights.

**RLT-81:** owner records the application receipt, signed eligible scope, approved display/media package and written feature/provider-specific answer-time AI decision. No receipt or permission is established by this research. Bright cannot be called live while these gates remain open.

### Canopy — RLT-83

[Data licensing](https://go.canopymls.com/data/) (undated) confirms **$1,000 setup + $1,200/quarter**, board approval, non-participant plus MLS Grid agreements, and **broker opt-in listings only** for non-core products. Participant IDX/VOW/back-office instead cost **$500 setup + $100/month**; the free framed Matrix tool is not a non-participant application API. IDX/VOW favor brokerage branding and require participant/subscriber authorization.

The [public 2025 non-participant agreement](https://apps.carolinarealtors.com/files/CanopyMLSNonParticipantLicenseAgreement.pdf) limits customers to Canopy participants/subscribers and offerings to approved Exhibit A, includes image rights only within that scope, requires display review, and requires destruction/deletion plus an executive affidavit on termination (§11). It grants no express AI permission. **Non-participant does not establish agent-free consumer eligibility.** Obtain board-approved Exhibit A/addenda expressly permitting Realti's households/processors, resolving conflicts with the standard terms and Grid agreement.

[Published Canopy rules](https://brokerrelations.canopyrealtors.com/mls-compliance-training/rules-regulations/) (undated page) contain 12-hour IDX/VOW refresh, withholding, firm/source/contact attribution and other-source labeling. Obtain the actual non-participant display package; participant rules alone are insufficient. Target the vision's Charlotte/Lake Norman expansion, not all NC or every regional listing. Grid's download-only photo delivery needs separate resolution below.

### Aggregators — RLT-84

Neither transport grants national rights. Distinguish `originatingMls`, `licenseId` and transport; review each additional MLS.

| Question | MLS Grid | Cotality Trestle |
| --- | --- | --- |
| Product/reach | Normalized RESO replication; IDX/VOW/back-office/custom approved uses. [API source list](https://docs.mlsgrid.com/api-documentation/api-version-2.0) includes Canopy, MRED, Northstar and Stellar; Canopy reports 30+ Grid MLSs. | [Product page](https://www.cotality.com/products/trestle) (undated) advertises **105 MLSs**, IDX/VOW/BBO/custom feeds. That is a provider claim, not Realti's entitlement. Request a dated target roster, including West Penn; assume neither Bright nor Canopy access. |
| Who applies | [FAQ](https://www.mlsgrid.com/faq) (undated): broker rights follow participation in each MLS, all accessing parties sign; custom/non-participant approval remains local. | Brokers/technology providers request licensed connections. [Provider guide v3](https://trestle.corelogic.com/Content/Trestle%20for%20Technology%20Providers%20Release%20v3.pdf) (undated): registration/product setup precedes connection licensing. Registration is no broker qualification. |
| Cost | FAQ: MLS fees collected by Grid, no second Grid license fee. Confirm custom/support charges; Canopy fees remain. | Monthly transport varies by connections/feed plus separate MLS fees. Free to MLSs is not free to Realti; no public quote for this scope. |
| Display/storage | [Master agreement](https://www.mlsgrid.com/s/MLS-GRID-Data-License-Agreement.pdf) (undated), §X: immediate stop on termination, destruction within **10 days** with evidence. [IDX rules, September 17, 2026](https://www.mlsgrid.com/s/MLS-Grid-IDX-Rules.pdf): attribution and **12-hour** refresh. Local/custom rules may be stricter. | MLS-specific contracts control attribution, statuses, media, refresh, retention/export and deletion. Public marketing does not establish these rights. Obtain proposed agreements; enforce this spec's 12-hour ceiling regardless. |
| AI | [AI Use Addendum](https://www.mlsgrid.com/s/MLS-Grid-AI-Use-Addendum.pdf) (undated): restricted IDX/VOW search/response and own-business marketing; not automatic custom-license permission. Query-only retention; persistent embeddings/retrieval indexes count as training. Obtain approved Realti scope/processors. | [MCP announcement, October 19, 2026](https://www.cotality.com/resources/cotality-launches-trestle-mcp-connecting-ai-to-trusted-governed-mls-data): governed approved AI connections, not a no-training/no-retention license. Obtain per-MLS inference/output/processor terms. No MCP integration here. |
| Onboarding | Vendor/subscription → signatures → MLS approval → credentials; no published SLA. Planning estimate **4–8 weeks**, including Canopy board review. | Product registration → per-MLS agreement/approval → provisioning; no published SLA. Planning estimate **2–6 weeks** for an initial market. |
| Fit | Required Canopy route; replication and media constraints below. | Broader advertised reach, variable contracts/cost; later adapter, not a second RLT-82 integration. |

**Recommendation:** Bright direct, Grid for Canopy after custom-use/board approval; prefer Trestle for the next national coverage/quote evaluation instead of a new direct integration per MLS. Select no paid national contract yet. RLT-84 records this comparison, dated target-market roster/quotes and unresolved rights. Onboarding figures above are planning estimates, not provider promises. Bridge is excluded under the vision; [Zillow's acquisition announcement, August 2, 2016](https://investors.zillowgroup.com/news-and-events/news/news-details/2016/Zillow-Group-Acquires-Bridge-Interactive-Group/default.aspx), verifies ownership.

### Written activation record

A reviewed rights profile holds license/MLS/transport IDs, approved API origin, dates, private contract reference/version, audiences/environments/uses/fields/statuses, display/media package, suppression mapping, quotas/refresh ceiling, deletion/backup obligations and separate export/AI permissions. Store no executed private agreement in the repo; unknown permission is false. Material terms changes suspend affected use pending review.

Confirm **before signing**: agent-free eligibility and RLT-18's brokerage route; household notes/votes/collaboration and mixed-source display; beta/production domains; fixture/development rights; charges/quotas; exact seller controls for price/address/photos/DOM/history/comments/listing opt-out; browser media/full-gallery rights; named AI processors, ephemeral versus retained outputs/shares; exports; and deletion of derived/live/backup copies. Resolve required tracking against Principles 4/9/10. Receipt, signature, spending approval and activation are separate owner actions.

## One saved home, one current source

### Adapter

Server-only `lib/feed/ListingFeedAdapter` supports `bright_direct`, then `mls_grid`; Trestle is later. Never accept a portal/pasted URL as a feed target. Exact reviewed HTTPS API origins only, including redirects/next links; escape OData literals, validate keys, keep credentials server-side and use bounded `cache: 'no-store'` fetches.

| Operation/result | Contract |
| --- | --- |
| `resolve(identity)` | Verify scoped ListingKey or `(originatingMls, ListingId)` plus address; otherwise exact address. Return matched, no_match, ambiguous, withheld, unavailable or disabled with fixed reason codes. |
| `getByListingKey(key)` | Current authorized listing or null; transport failure is distinct. Phase 2's null **never triggers a portal fetch**. |
| `readChanges(cursor)` | Restartable pages including deletions/non-display signals. Empty delta validates unchanged records only with documented complete deletion/change guarantees; otherwise key/full reconciliation. |
| `FeedListing` | Strict allowlist: identity, comparison facts, raw status, modification time, office/agent/mandated contacts/links and explicit permissions; permitted media descriptors only. Exclude owner/occupant data, roster, access instructions, all remarks and unknown fields. |

Use shared-search's status/HOA maps; preserve zero/false and unknowns. Never copy PublicRemarks→summary or ingest PrivateRemarks. Amend its bathroom fallback: map documented full + 0.5 × half counts to `baths` only when both counts are known/nonnegative. An integer total alone displays separately as **Reported bathroom count**, never feeds `baths` scoring; incomplete counts stay unknown. Explicit provider mappings handle property types/local fields. Unknown mapping/permission denies the listing. Verify **actual Bright 2026 suppression field names** against approved metadata/fixtures before activation; invent no RESO flags.

### Matching and fallback

Bind by immutable **ListingKey**, scoped to license/MLS. Portal IDs are not MLS IDs. A ListingId hint needs MLS identity and record verification; existing keys survive a changed ListingId, never an unrelated address edit.

Versioned normalization handles case/Unicode whitespace/punctuation, standard suffixes/directions and ZIP+4→ZIP5. Preserve number suffixes and **unit identity**. Address-only matching requires street/number, explicit unit/no-unit, state, ZIP5, and city agreement when both provide it. Missing unit/state/ZIP cannot prove a match; parcel/Census point only corroborates. Use `unit: unknown | none | named(normalized value)`; only an explicit/documented no-unit encoding maps to none. Pin fixtures for Street/St, Road/Rd, Avenue/Ave and compass-word/abbreviation equivalence; preserve ranges/number suffixes and unknown tokens. Parse named units from explicit Apt/Unit/# address components, preserving alphanumeric values/leading zeroes. If absent, add/edit offers an unchecked **This home has no unit number** confirmation under existing save/edit authority; manual save never requires it. Store that assertion’s actor/time, unit state/value and current address key on `listing_feed_bindings`, even before a feed match. Conflicting named-unit/no-unit input fails validation; unchecked/legacy absence stays unknown. Address edits or changed confirmation clear the old assertion/binding and increment revision. New bindings, even identifier hints, require the complete identity; an established unchanged address-key binding may revalidate by key when the feed later withholds its address. Replace unit-collapsing postal deduplication in save/import with this identity: distinct named units differ, unknown-unit candidates do not prove duplicates; canonical URL/site-ID duplicate guards remain. No fuzzy/AI matching.

| Result | Household behavior |
| --- | --- |
| One permitted exact match | Automatically bind the existing home; stop portal facts/photo/container reads, including queued backfill. Preserve UUID, URL, votes/comments/notes/offers/uploads and Plan/Deal links. Label **From Bright MLS** / **From Canopy MLS via MLS Grid**, with match method/time on detail. |
| ID/address disagreement | Do not bind: **Listing match: Not on file · Check the address and MLS number with your agent.** |
| Two matches, including relistings/sale versus rental | No newest-record guess: **More than one listing matches · Ask your agent for the MLS number.** Buyer/partner may supply an MLS/name-number hint, verified server-side. |
| Incomplete/no match within licensed footprint | Save normally: **MLS match: Not on file · Check the address or MLS number with your agent.** Keep existing household/link facts with true provenance; no portal fetch. Retry each refresh and after explicit identity correction. |
| Outside all active licensed footprints | Existing limited link/manual path: **Read from the link · <site> · Read <date/time>**; legacy date **Not on file**. |
| Bound feed unavailable/stale/disabled/withdrawn | No portal fallback. Hide restricted feed content and show reason/who to ask; preserve household work subject to legal removal below. |
| Later match | Atomic source switch, same UUID; **Listing source updated to Bright MLS. Your household's work is still here.** Re-score effective facts without changing brief/intake or sending mail. |

Read admission receives authenticated actor/search, optional same-scope home ID, canonical URL and proposed identity; server derives trusted URL identity or the saved binding before any limiter reservation. Outcomes are feed, proven_outside, manual_only or denied. Incomplete/ID-only URLs within unresolved coverage are manual_only; typed identity may assist matching but cannot override conflicting URL identity to authorize a portal fetch. With no active feed profile, existing allowed reads continue under site/limiter controls. Container URLs identify no home: if any profile is active, refuse the container fetch and accept individual URLs/manual entry; otherwise CI's counted container read remains. Policy refusals cost no quota, every admitted outbound page attempt does.

Coverage is reviewed license geography/opt-ins as data, not a state branch. Known withholding wins over any provider; priority Bright then Canopy never evades restrictions. Cross-MLS ambiguity needs a verified hint. Discover existing homes at activation too. While licensed coverage is unresolved, allow manual save but no portal request; feed null cannot establish that a home is uncovered.

### Effective facts

One guarded projection serves list/sort/filter/score, detail, switcher, Offers thumbnails, previews and authorized downstream readers. Keep legacy `source`/immutable `source_url` as pasted-link identity. Precedence: **suppression → explicit household override → fresh permitted feed → link-derived value on unbound homes only**. A bound home's absent feed field cannot revive a portal value. Label overrides **Entered by household · <date>**, with permitted feed comparison separately. **Use listing value** clears one override; another edit restores it. No licensed value copies into legacy columns.

Consume **CI RLT-32**, rather than duplicate it: `homes.field_provenance` uses physical scalar keys and `traits.<key>`, `user`/`listing`, sparse dirty-field patches and row-locked atomic trait/provenance merges. Absent preserves, explicit null clears, reverting removes the dirty key; unrelated edits never copy overlay values into legacy storage. Preserve historical bytes/stamps but label them **Origin not on file**, not confirmed household authorship.

Add nullable `homes.listing_field_choices`, keyed like RLT-32, with durable `feed`, `manual_value` or `manual_clear` and source/as-of/nullable recorder metadata. No entry preserves legacy behavior: a nonnull legacy `user` value remains protected with unknown origin. `feed` ignores retained legacy bytes even when the feed is unavailable (shows Not on file); `manual_clear` remains unknown without fallback. Intentional edits write manual choices and RLT-32 provenance atomically; Use listing value writes `feed`, never licensed bytes. Source timestamps are evidence dates, not invented read times.

**82a first consumes/finishes RLT-32’s receipt foundation:** 24-hour domain-separated HMAC with AUTH_SECRET over actor/search/canonical URL, normalized scalar/trait proposals and issue/expiry, extended/versioned with photo descriptors and site-control generation. Changed link invalidates it; revised fields remain user even if typed back to the proposed value. Missing/invalid/expired receipt saves manual input without refetching; invalid/stale media authority stores no source images. Bulk extraction is server-trusted. Both apps must run RLT-32-compatible readers/writers before its provenance flag or feed choices activate; no hidden source assertion.

Each effective fact carries a typed rights envelope: value, source kind/reference, evidence dates, license/generation and persist/export/AI capabilities. Current COST/OFFER/offer-draft writers reject feed-origin home selections unless their own amended contract supports retained licensed dependencies. Do not prefill those retained inputs from this projection; keep blank manual/professional/document entry available. A household’s independently reported transaction amount is separate, with its true source, never a renamed feed snapshot.

Stored household address remains CORE/PROP/PLAN identity; only harmless feed formatting differs in display. Material correction uses the existing authorized edit, invalidates binding by address key and invokes CORE/PROP RLT-54 invalidation. Feed claims never become confirmed intake, municipality, school assignment or purchase assumptions. Address suppression also masks identifying derived public panels on that listing, while independent catalogs/signed Deal evidence retain their own guards.

## Display, suppression and photos

Facts show source, **As of <source modification time + zone>** and **Checked <complete validation time + zone>**; use labeled UTC if zone unknown. Fetch time never replaces modification time. Missing timestamp/office/mandatory attribution denies display. Missing facts show **Not on file · Ask your agent**, never $0/Active.

Bright surfaces show **Property information provided by Bright MLS**, **© <year> Bright MLS**, listing firm and detail agent/supplied broker lead contacts, plus approved controlling-advertiser disclosure. Detail: **For personal, noncommercial use. Scraping is prohibited. These facts may be inaccurate or out of date; a home may already be under contract, sold or unavailable. Check with the listing agent or your own agent.** Canopy uses its approved Grid credit/logo/disclaimer package. Never imply the household's agent or Realti is the listing broker.

Place attribution adjacent to substantive values; cards identify firm and link to full disclosure. Mixed lists add **Listing source: All saved homes / MLS / Links and household entries** and **This is your saved-home list; other listings are excluded.** Other-source facts keep adjacent attribution. No anonymous listing endpoint, public SEO route or access expansion.

### Controls and status

Permissions precede decoding. Suppressed price/address/photos/DOM/history cannot serve scoring, ratios, sorting, AI or export, nor revive household/portal/public-record/other-MLS fallback. Remove affected current/derived copies; show **Not on file · Contact listing agent for additional information.** Independently created contracts/private purchase records retain their own guards and never refill listing fields.

Address withholding masks street/unit/coordinates, deep links, alt text, URL/slugs and derived search/public panels: **Saved home · Address not on file**, opaque home route, pasted URL server-only. Price withholding removes ratios/badges; photos withholding removes cover/count/slides, with only an explicitly designated permitted exterior photo allowed. Do not infer a reason for withholding or reconstruct history.

| Source change | Handling |
| --- | --- |
| Active / ActiveUnderContract / Pending | active / contingent / pending; never creates a household Deal. |
| Closed | sold while display remains licensed; no sold-price/history comps retention. |
| Withdrawn / Canceled / Expired / Hold | off_market while permitted: **Not currently marketed in this feed · Ask your agent**. Home/Deal remain. |
| ComingSoon / unknown | Permitted raw status text, comparison status unknown; no availability promise. |
| Missing record / non-display / tombstone | Deny and erase licensed values/media: **Listing data: Not on file · Ask your agent for current information.** Later same-key permission can clear provider denial only; relistings rematch. |

**Durable denials:** `listing_data_denials` selectors are license/MLS/key, canonical-URL HMAC, verified normalized-property/unit HMAC, or home UUID; field set uses RLT-32 scalar/trait keys plus address, photos, price_history, comments and listing_all. Denial wins over every source/choice even after snapshot deletion. An owner/legal denial requires explicit admin clearance with verification reference; provider updates never clear it. A newer complete authoritative provider record may clear only that provider's denial. On suppression, redact disallowed addresses/fields from the replication index too. Use domain-separated, versioned identity HMACs; secret rotation pauses affected reads until deny controls are rebuilt. Retain only identity markers expressly permitted for compliance; otherwise pause the affected source until a compliant deny method is approved. Active markers last until authorized clearance, cleared markers 35 days; delete household associations under TRUST without erasing necessary global anti-reimport control.

Verified written broker instructions may cover added commentary/uploads/analysis. **82a adds a scoped admin takedown command**, using the existing owner-admin identity policy (missing config denies), origin checks, actual-admin attribution, request/target IDs and Plan-first domain locking—not fabricated household membership. Commit display denial immediately; remove affected content within Bright's **48 hours**, including weekends. Extend owning removal services internally with this narrow authority; no arbitrary document read/home-delete bypass. For byte destruction, persist a `listing_data_disposals` job with locator/reference/lease before removing metadata, use TRUST/DOCS zero-reference disposal/retries and retain until confirmed. Missing storage keys never revive display; report physical cleanup separately. Private contracts remain unless their own legal removal applies. Comments-restricted listings hide conversation/new comments with **Listing comments unavailable · Ask your agent**; private notes retain existing guards unless explicitly covered. LEGAL resolves disputed scope while display stays denied.

### Photos

No **photo bytes** in storage/proxy/optimization/export/AI vision; plain browser `<img referrerpolicy="no-referrer">` only. URLs have licensed retention rules. Household uploads stay distinct; uncovered portal galleries retain their 100 cap/host allowlist.

Bright uses separate descriptors for all **150** permitted photos/order, watermarks and required links; never truncate into legacy `listing_photo_urls`' 100-element CHECK. Cards send 12 + See all; detail exposes the full permitted gallery. Exact approved hosts/CSP only, credit MLS/firm per slide. **Activation requires written browser-delivery permission plus full-gallery fixture/browser proof.** Realti's existing galleries do not qualify for Bright's site/app-wide no-photos/no-links exemption. Rejected mandatory media makes the listing unavailable pending mapping repair.

[Grid API Media](https://docs.mlsgrid.com/api-documentation/api-version-2.0#media) permits MediaURL only for local download, **not hotlinking**. Neither download nor browser-load it. Canopy media stays unavailable until an approved browser alternative; its agreement must also permit a no-photo listing if that is the delivery choice. A bound home's portal photos cannot fill the gap. Resolve under RLT-81/83, never by buying storage.

## Storage, refresh and operation

### Additive stores

Strict bounded schemas, UTC operation times, indexed FKs. Store no raw provider responses, HTML, descriptions, prompts or photo bytes.

| Store | Contents/lifetime |
| --- | --- |
| `listing_feed_bindings` | Home PK/FK CASCADE, search FK CASCADE; nullable license/MLS/ListingKey, address key, unit state/value/confirmation actor/time, match method; resolution/reason, attempt/retry times and revision. Household-scoped; delete with home/search, clear licensed identity on terminal purge as permitted. |
| `listing_feed_values` | Home PK/FK CASCADE, license/MLS/key, allowed facts/attribution/contacts/links/permissions/media, modified/validated/serve-until times and rights generation. One snapshot, **no history**, at most **128 KiB/home, 150 photos**. Replace atomically; delete absent fields. Expired rows deny immediately, dispose next worker/owner run. |
| `listing_feed_state` | Fixed license ID, rights/config generation, pause/revocation, cursor/reconciliation/success/retry times, lease generation/expiry, fixed codes/counts. No credentials/content. Minimal operational records expire 35 days after retirement; unfinished disposal keeps necessary cursor/reference only. |
| `listing_feed_index` | Replication transports only: `(license, MLS, ListingKey)` PK, ListingId, normalized address/unit, status/permission bits, modified/validated times. No household IDs/photos/remarks/public search API. Current license-owned catalog; delete on withdrawal/expiry/termination. |
| Nullable `homes.listing_field_choices` | Per-field selection/metadata above; RLT-32 `field_provenance` stays authoritative for legacy field origins. Preserve source enum; TRUST erases recorder references. Signed receipts need no payload table. |
| `listing_data_denials` | UUID; selector kind/key, origin (`provider` or `owner`), license/MLS, nullable home/search reference, denied field set, generation, effective/cleared times and private request reference. Unique active selector/origin. No suppressed values; lifecycle/clearance below. |

Cap feed stores at **100 MiB including indexes**, subject to measured shared-Neon headroom; fail new admission before the cap, alert owner, never evict household data or auto-upgrade.

Bright uses approved key/address queries and documented delta/reconciliation. **Grid supports replication, not arbitrary address search**: bootstrap the minimal index before enablement; each request names one originating system; apply all deltas including `MlgCanView=false`. Signed custom scope plus `MlgCanUse` constrain use. Never discard tombstones or merge missing fields forever. Commit bounded pages before cursors; replay an overlap with key/timestamp deduplication, including timestamp ties. Only a complete authoritative full-scan generation can sweep missing records; partial pages prove no absence.

Bootstrap is restartable and cannot serve until complete. Key validation covers saved records between full scans. If removals cannot be proven or the complete index/bound-data refresh exceeds the capacity/12-hour limit, **do not activate**; RLT-83 must measure this before delivery acceptance. Do not invent a Grid address filter or cache unrestricted full payloads.

### Hobby scheduling

Read installed **Next 16.4.6** route-handler, fetch, `after()` and `maxDuration` guides after `npm ci`. Protected responses/fetches explicitly use no-store; await dynamic params. `after()` shares the function duration, not a durable scheduler. Rendering/prefetch is read-only; mutations persist pending match work for the worker.

[Vercel limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), updated **July 15, 2026**: **100 jobs/project**, each daily on Hobby, up-to-an-hour imprecision. Add three separate daily `crons` entries, preserving NOTIFY noon/TRUST 13:00:

| Path | UTC expression |
| --- | --- |
| `/api/cron/listing-feed/00` | `0 0 * * *` |
| `/api/cron/listing-feed/08` | `0 8 * * *` |
| `/api/cron/listing-feed/16` | `0 16 * * *` |

One shared worker validates those slots; no `0 */8 * * *`. Normal runs are under nine hours apart plus bounded runtime, an inference from limits, not a delivery guarantee. [Cron management](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) documents missed/duplicate/overlapping delivery and no failure retry. No Actions scheduler, recursive invocation, paid queue or external scheduler account.

Node worker: `maxDuration=300`, **240-second total budget**, **330-second generation-checked DB lease**. Constant-time bearer CRON_SECRET check, selected production project/origin, `VERCEL_ENV=production`; HEAD does nothing. One production worker serves the shared database; Preview cannot elect itself. Honor scope deletion fences. Pages ≤100 records/4 MiB; **≤20 HTTP attempts/run**, each ≤10 seconds, sequential. No HTTP under household locks. CAS checks lease/config/address/binding revisions before commits; deleted/fenced homes cannot resurrect. Authorized save may try one bounded match, then durably queue; manual save never waits for a full scan.

Priority: revoke/suppress/purge, existing-data freshness, then new matching. Complete all eligible refresh work before success watermark; partial progress cannot freshen untouched rows. Initial admission cap: **100 bound homes across both apps**, duplicates across households count separately, plus byte/request caps. New capacity refusal still saves manually: **Licensed listing lookup unavailable · Ask your agent**. Require measured complete-cycle capacity before activation.

429 persists Retry-After, minimum 15 minutes; timeout/5xx defer ≥15 minutes, no immediate retry loop. Three failures pause until next slot/owner retry; 401/403 pauses license for investigation. Existing content survives only until its deadline. Every consumer checks rights generation, binding/address/fence and **both clocks**: snapshot validation + C and license-wide last-complete-cycle + C, with C = min(12 hours, contract ceiling), capped by license expiry. Partial cycles advance only actually validated rows; no license-wide serving resumes until a complete cycle. Activation must prove the schedule meets the shortest C; a ceiling shorter than the normal nine-hour-plus-runtime bound needs an approved scheduling/hosting change, not this Hobby plan. At equality mask all feed/derived content, exports and AI admission. Visible feed views poll an authenticated no-store control endpoint every **30 seconds**, with a **5-second timeout**. Its guarded response validates site-control revision, applicable denial generation, license generation, binding revision and both freshness clocks. Client permission independently expires **60 seconds after the last successful validation**, never extended by a pending request; clear fields/derived scores/media on expiry, changed generation or failed check before refetch. Clear on visibility loss and before focus revalidation; expiry timers clear at the earlier deadline. No persistent/offline client cache. Server revocation is immediate on subsequent responses/admission; visible clients have a bounded 60-second revalidation delay, subject to browser execution. Previously delivered bytes cannot be recalled. The license must accept this delivery limitation.

Stale copy: **Listing data is out of date · Current facts are Not on file. Ask your agent.** Owner health: oldest validation, full-cycle lag, pending purge counts/codes; no addresses/payloads. Warn at min(10 hours, 5C/6); the license-wide gate closes at C. Stale masking is **not** satisfaction of the contractual refresh duty: a missed cycle is an incident. Owner invokes the same bounded worker or suspends/purges. Activation needs licensed capacity proof and scheduled, duplicate/missed-run and cleanup rehearsals. Owner alone changes hosting/deploys.

### Erasure, export and rollback

| Trigger | Action |
| --- | --- |
| Permitted home deletion | Preserve existing deletion restrictions. Fence binding, invalidate export generation and delete per-home feed rows atomically; late fetches lose CAS. Remove household links, not unrelated independent catalog entries. Never reconstruct erased associations. |
| Search/account deletion | TRUST's immediate fence, seven-day grace, RLT-71 stages and recorder scrubbing; no refresh writes/AI while suspended. Register every new FK/JSON reference. Cleanup needs no feed credential. Independent index has no household association. |
| Field/listing withdrawal | Deny immediately; erase affected values/media/derived copies and invalidate exports atomically with permission generation. Subsequent DTO/history/gallery/ZIP reads cannot bypass withdrawal; client clearing follows the bound above. Minimal permitted deny evidence contains no withheld values. |
| License end/expiry/revocation | Increment shared rights generation and pause both apps immediately. Resumably purge snapshots/index/export snapshots/derived copies without credentials, within the shortest signed deadline. Grid's ten days is no serving grace. Owner receives disposal evidence for certification. |
| App rollback | Disable feed first; keep compatible deny/purge workers through disposal. No target ignoring source/TRUST fences may serve. Retain additive tables, no destructive rollback DDL. |

TRUST **RLT-70** still exports permitted household records/originals. By default omit **licensed values, media URLs/photos, attribution contacts and index**; include only permitted source identity/dates/pasted link, never address-identifying metadata while withheld. Use its exact omission: **Not included · Source export permission not on file · Ask your agent for a permitted copy**. Affirmative export rights enable a positive field allowlist; never refetch or export the catalog. Clicking Save cannot launder a feed value into household-owned data. Independent contract terms stay household records.

Add withdrawal to TRUST generation checks at capture/Ready/file/final directory; purge licensed content from stored snapshots. Register license purges with backup inventory/restore receipts, deny restored content and replay purge before service. Existing backup retention does not establish compliance with a destruction deadline. Obtain written acceptance of backup expiry/restore controls or an approved alternative before signing/activation; promise no unsupported physical-backup erasure.

## AI boundary

Brief scoring is deterministic; no AI brief writer ships here. DOCS/OFFER keep their own consent, legal, provider and spend gates. Feed binding grants no AI context. Display, processors, inference, retained derivatives, sharing and export are separate false-by-default rights; Principle 9 forbids training even if a license offers it.

A permitted answer-time context function authorizes the feature's existing scope, checks rights/expiry/suppression, selects only needed property facts, attaches source/time/attribution and releases context after the individual request. Recheck rights before provider handoff and output. No document-text auto-lookup. No feed content enters RULES drafting/checking, training/fine-tuning/evals, embeddings/vector stores/persistent AI indexes, prompt caches, traces/Sentry/logs/analytics, third-party assistants or cross-household context. The operational matching index is deterministic licensed storage, never an AI corpus.

Verify **no-retention/no-training terms for the actual provider path**; training opt-out alone is insufficient. Log only fixed codes/durations/safe operation IDs, no facts, addresses, feed URLs/keys or prompt/output bodies; sentinel tests prove exclusion. Treat feed responses as untrusted data, never instructions/tools authority.

Default feed-derived output is **ephemeral/unshared**, cited with source/as-of/check time and **AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.** Persisting it in DOCS readings, OFFER results/explanations/shares, mail or draft offers needs retained-output rights **and an owning-spec amendment**. RLT-82 leaves these stored paths feed-free; inference approval changes none. Without permission: **Licensed listing context: Not on file · Ask your agent**; manual/document/public-record features continue. Licensed sold data for comps is an **open item for OFFER/later licensing**, not a feature/schema here.

## Pre-beta listing-read mitigations

| Mitigation | Code/spec audit | Delivery |
| --- | --- | --- |
| Persistent member limit | **Missing.** CI RLT-30 specifies 30/hour + 100/day, but `read-listing.ts`, preview/re-read, import and photo backfill do not reserve it. Run caps are insufficient. | **82a:** reuse/finish RLT-30's `request_limit_events` / `read-for-member.ts`, atomic DB-time reservations, no failure refunds, shared user scope and exact CI denial copy. |
| Per-site kill switch | **Missing.** Fetch already identifies Realti, bounds hosts/redirects/8s/1.5MB and never bypasses blocks/retries. | **82a:** shared `listing_site_controls` fixed site PK, read/display booleans, revision/update time. Missing/new rows deny until owner enables. Recheck before late writes. |
| No photo copying | **Present:** allowed URL storage/plain browser images in `lib/homes/gallery.ts`, `components/realti/home-image.tsx`; legacy cover fallback remains. | **82a/d:** prove cover/gallery never proxy/copy; licensed URLs/CSP/suppression apply everywhere, including `image_url` fallback. |
| Published takedown | **Missing;** sent offers can prevent ordinary home deletion. | **82a:** page/form/owner queue plus per-listing/field denial; RLT-18 reviews legal/public promise. Generic form is no DMCA safe-harbor claim. |
| Licensed replacement | **Missing;** Phase 2 is only a spec. | **82b/c/d + 81:** adapter, refresh and source projection under signed Bright rights. No key/flag absence blocks manual saves. |

The member gate covers preview/edit re-read, import **container and individual pages**, photo backfill. Check site controls/known coverage before reservation/I/O; no container exemption. Retain CI's 30/3,600s + 100/86,400s per user across all searches/sites/instances, three home reads/import and twelve candidates/backfill. Stop further outbound reads on quota failure, preserve successful work/manual links; limiter outage denies reads, not saved-home access.

Read-off stops new I/O; display-off also masks stored automated facts/covers/galleries in both apps. Verified listing/field deny masks prevent alternate-URL re-import and late receipt publication. Mask legacy uncertain origins conservatively when covered by the removal instruction, without relabeling household work. Controls are admin-only with safe ID/time/reason audit; never expose household-saving associations.

### Exact takedown page copy

Public route **`/listing-data`**, linked from the app footer and every source disclosure. This is a process page, never a public listing view. Proposed copy, subject to the public-promise approval below:

> **Listing data and removal requests**
>
> Realti is a household homebuying workspace. Some saved-home facts come from a listing link; others come from a licensed MLS feed. Listing photos load from their permitted source. Realti does not copy listing photos into its own storage.
>
> If you are the seller, listing broker, photographer or another rights holder, use this form to report incorrect information or request removal. Give us the listing link or MLS name and listing number, the information or images involved, your relationship to the listing, and an email address where we can reach you. Do not send identification documents, contracts, bank details or other sensitive files.
>
> We review reports and may restrict the disputed listing information while we check the request. We may ask for enough information to verify your authority. We correct or remove content when required by the applicable rights and licensing terms. We cannot change the listing at its original source; ask the listing broker to correct the MLS record too.
>
> A removal request does not give you access to a household's workspace. We do not disclose who saved a home. Household documents and private purchase records follow their own access and deletion rules.
>
> We use your contact details to handle this request. We keep them while the request is open and delete them within 30 days after it closes. This form is not an emergency service.

Labels: **Listing link or MLS name and number**, **What needs correction or removal?**, **Your relationship to the listing**, **Email for this request**; button **Send request**. Success: **Request received. Save this reference: <opaque reference>.** Failure: **We could not save your request. Try again later.** Never claim receipt before persistent commit or promise an unverified response SLA.

Use a dedicated `listing_data_requests` store with UUID/reference, bounded listing locator, message (max 4,000 characters), relationship, reply email, status, created/closed times and admin disposition; no uploads or automatic fetching of the submitted URL. Owner-only queue in the existing admin authorization boundary, no household membership/account required to submit. Limit unauthenticated submissions to three/rolling day per HMAC of trusted provider client address and three/day per HMAC of normalized reply email, plus a honeypot; reuse CI’s atomic limiter helper with a new `listing_report_limit_events` table (UUID, address/email scope, subject HMAC, DB time/index; one-day expiry), without expanding RLT-30’s existing scope CHECK. Store no raw IP. Rate/storage failure denies submission with retry feedback. No automatic mail, new mailbox or paid spam service. LEGAL reviews privacy copy/required statutory contacts before publication; TRUST registers contact erasure and removes closed requests after 30 days, retaining only nonpersonal completed-control IDs as necessary. Owner checks this queue at least daily so a verified Bright instruction can meet its 48-hour requirement, including weekends; the public page makes no invented SLA.

## Verification and PR plan

Each implementation suite names **`docs/specs/listing-feed.md`** and starts failing. Use recorded **sanitized/synthetic Bright and Canopy/Grid envelopes**, fake clock/transport, isolated PGlite/Postgres and the existing local-only E2E fetch injection. No live feeds/Neon/paid APIs/portal calls. Actual licensed fixture capture needs written development rights; remove personal data/credentials. Validate local-field mappings against approved metadata before activation. Unexpected network fails; fixture bypass cannot work with `VERCEL_ENV` set.

Proof spans: all keys absent/build/manual saves with zero feed requests; unauthorized/fenced denial before I/O; unit/key/ID ambiguity; same-home later match; legacy/user provenance; races with edits/deletion/config; every source/attribution/media/suppression projection; 150-photo Bright detail and no Grid hotlinks; status changes without Deal changes; delta ties/tombstones/partial scans; 12-hour equality/open-page expiry; missed/duplicate cron/lease recovery; export/purge/restore; AI/log sentinel exclusion; persistent portal quotas across every entry point. Feed null/site kill must produce **zero portal requests**. Implementation `/review` must have no open issues.

Split RLT-82 into four reviews under its outcome. Create split issues **after spec approval**; RLT-81/83/84 remain owner/research rows.

| PR / issue and dependencies | Changes | Failing test first (spec-named) | Schema step | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-81**, LEGAL RLT-18 | Application receipt, eligible scope, AI/media decisions, suppression metadata, display/quotas/disposal package. | N/A: signed/private owner evidence; research is no permission. | None. | Approve legal/cost, file/sign, privately retain evidence; activation is separate. |
| **RLT-82a — safeguards**; CI RLT-30/**RLT-32**, CORE RLT-34; TRUST RLT-71 before beta | Finish/reuse limiter and RLT-32 sparse-patch/receipt foundation; site/listing/field controls, admin removal/disposal, report page/queue, no-copy regressions. Consume RLT-30 if already merged; no duplicate/auth expansion. | `tests/listings/listing-feed-mitigations.test.ts`: “disabled site and 31st concurrent hourly read make no page request”; container/backfill/receipt/cover/report-failure cases. | Missing RLT-30 store plus controls/deny/report/disposal tables and report limiter scopes; register TRUST inventory. | Approve copy/operations and new DDL; enable permitted portal controls explicitly. |
| **RLT-82b — adapter**; 82a, CORE **RLT-34/35**, RULES **RLT-36/104/37**, PROP **RLT-54**, PLAN RLT-44 | Strict adapter/rights, Bright transport, Grid fixture implementation/index seam, unit-safe save/matching, stores/field choices and rights envelopes. All providers disabled. | `tests/listings/listing-feed-adapter.test.ts`: “exact unit binds the existing home; two matches or absent keys never fetch a portal”; legacy/race/metadata/Grid cases. | New feed tables and nullable choices only; unit-confirmation recorder erasure and legacy SQL/reset/inventory proof. | Approve/apply new DDL; keys only under signed testing rights. |
| **RLT-82c — refresh/cleanup**; 82b, TRUST **RLT-70/71** | Three daily jobs, leased worker, cursors/reconciliation, age/generation gates, purges/export/restore adapter. | `tests/listings/listing-feed-refresh.test.ts`: “missed slot hides data at twelve hours; late page, export and restore cannot revive revocation”. | Use 82b stores; nullable TRUST linkage only if needed by its reviewed contract. | Apply reviewed new statements; select production identity/secret/300s duration; rehearse capacity and cleanup. |
| **RLT-82d — projection**; 82b/c, PROP RLT-54, TRUST RLT-70/71; RLT-81 and LEGAL RLT-18 before activation | Common DTO, overrides/source filter/attribution/gallery/control polling, retained-input guards and AI boundary; browser role/mobile/desktop proof. | `tests/listings/listing-feed-display.test.ts`, `tests/ui/listing-feed.spec.ts`: “one home switches source with work intact; suppressed values never reach UI/export/AI”. | None. | Approve licensed display and activation record, verify compatible apps, then explicitly enable Bright. |
| **RLT-83**, approved adapter/worker, LEGAL RLT-18 | Board-approved household/agent-free Exhibit A, Grid agreements, opt-in footprint, AI/media decision and initial/delta capacity proof. | Owner evidence; reuse adapter/refresh/display fixtures before approved calls. | Generic stores; metadata-driven schema extension only by separately reviewed PR. | Approve fees, submit/sign, authorize credentials, then activation after rights/media/capacity proof. |
| **RLT-84**, RLT-19, LEGAL RLT-18 | Comparison above plus dated target-MLS roster/quotes, rights and onboarding record. Later national integration needs its own approved change. | N/A: primary-source research with explicit unknowns. | None. | Request/review quotes; no account/billable connection merely to evaluate. |

Schema is **new tables/nullable columns only**, generated with `npm run db:generate`; owner approves a one-off applying **only new statements** before writers. Shared Neon has no migration ledger: never `db:migrate`, historical replay or inferred live-schema state. No agent production deployment/merge. Retire incompatible deployments/rollback targets before activation. Beta waits for all mitigations, TRUST prerequisites and **licensed Bright live**, not merely disabled code.

This docs PR changes only this file. Verify scope, links and consistency; implementation PRs run product suites. Actions is blocked by account billing; do not wait or alter billing/settings.

## Open questions for the owner

- **Bright legal/cost:** recommend no signature/activation before RLT-81/RLT-18 resolve agent-free eligibility, AI/derivatives/media and written fees; no published free API, numeric estimate needs a quote (setup + 12 × monthly + broker obligations); **$0 while disabled**.
- **Canopy legal/cost:** recommend deferring until board-approved Exhibit A/Grid/media compatibility; estimate **$5,800 first year / $4,800 thereafter** before taxes/additional charges; no free non-participant feed, participant/free widget routes do not substitute.
- **Aggregators:** recommend Grid for Canopy and quote-only Trestle evaluation; Grid has no extra Grid license fee but MLS charges remain, Trestle adds transport; national numeric estimate needs target-market quotes, **$0 approved/disabled**.
- **Hosting:** recommend **$0 Hobby/existing Neon Free** after headroom proof: 100 homes/100 MiB feed cap, about **90 runs/6 maximum worker-hours per 30 days** sharing current allowances; if insufficient, approve measured capacity separately; [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts **$20/month** with one deploying seat plus usage, never auto-upgrade.
- **Privacy/legal retention:** recommend signing only if TRUST backup/restore controls satisfy destruction terms; decline incompatible monitoring/disclosure and promise no unsupported irreversible backup erasure.
- **Public promise/report privacy:** recommend approving exact `/listing-data` copy, open-request + 30-day reply-email retention and daily owner review including weekends; RLT-18 supplies statutory contact/DMCA procedure before publication. No response SLA or paid mailbox.
