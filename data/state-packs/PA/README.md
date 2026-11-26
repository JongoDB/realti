# Pennsylvania release 1: owner review candidate

This is the RLT-41 statewide data candidate for [the PA spec](../../../docs/specs/state-pa.md). It contains 25 rule versions authored by the AI coding agent Codex outside the RULES drafter, 47 declarations, nine topic records and 67 county time-zone mappings. They are not human-authored and are not checked RULES drafter output. The owner must review each rule, obtain the independent check and explicitly confirm it. RULES drafting and checking stayed off, with no model, Gateway, Anthropic or Firecrawl calls and $0 provider spend. It adds no evaluator, application behavior, schema or dependency.

`1.json` is the strict schemaVersion 1 import envelope. `evidence.json` is a research sidecar, **not** an import file or authority projection. Every rule is AI-drafted, with null reviewer/last verification; all eight readiness entries remain pending. A file, merge, dry-run or import cannot confirm a rule. The separate independent check and explicit owner confirmation remain required.

## Evidence and limits

Research used plain HTTPS GETs of official public sources on November 26, 2026. The sidecar records each response URL, UTC check time, status, bytes, content type and raw SHA-256, including denied requests and soft errors. It joins every pack source to its successful response and excerpt hash. A 403 body, challenge page or HTML soft-404 is never cited as legal text. The official Pennsylvania public statute viewer supplied the laws when the old Legis links were denied; its published iframe document URLs are recorded. No authentication, challenge bypass, mirror, browser execution or paid retrieval was used.

Pack snapshots contain short actual-text excerpts selected by Codex only. Each citation is an exact substring of its pinned excerpt; its hash is the canonical excerpt SHA-256. **That hash differs from the raw HTTP response hash.** This is not a claim of full-page ingestion, robots clearance, a successful independent check or current-law verification. No editorial cross-reference, source note, authority note, private form clause, PAR article or household data is stored. Raw research pages stay outside the repository. No sales dataset, owner records or comps were downloaded.

Source rights remain **pending owner review before import**. The `public_government` classification is not a completed legal attestation. The source permission notes retain that pending review. Actual regulatory text is distinguished from editorial material by 1 Pa. Code 3.44; its raw text hash is `162ba1dd08f4cec5fe61e29bf27bab09a4688f3e5d138a9c90b9d89122211c28`. Its express consent conflicts with the site's generic for-profit reproduction footer; the sidecar records the consent excerpt, source and hash, disclaimer hash and conflict for the owner. Government-edicts treatment supplies the statutory-text basis. No editorial/source/authority notes are quoted.

Claude settled these in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse them. This was Claude **(coordinator)**, not an owner rights attestation.

| Evidence limit | Candidate treatment |
| --- | --- |
| Act 74 was approved October 22, 2026, with a 60-day commencement, December 21. The Insurance Department's retrieved flood page did not establish a posting in accordance with 7305.1 or its date. | `PA.disclosure.flood-notice` remains unchecked with null `effectiveFrom`. A future version needs the later of December 21 and the evidenced posting date. A page timestamp, generic flood guidance, enactment or the separate form-revision provision is not posting proof. Tests of known posting dates use explicitly synthetic, non-importable evidence. Review this gap before December 21; it is not a finding that no posting exists. |
| Philadelphia's official homestead page and application returned 403; the statute permits a City-set date but does not establish that actual selection. | `PA.homestead.philadelphia` is the coordinator-approved gap task, **Ask the City of Philadelphia**, with no annual descriptor or invented effective date. This deliberately replaces the spec inventory's December reminder until official evidence is available. |
| Section 8584(b) establishes March 1 outside the first-class-city exception. Its retrieved amendment metadata identifies Act 131 of 2012, July 5, 2012, effective immediately, amending subsections (b) and (c). | The March descriptor has `effectiveFrom: "2012-07-05"`: current wording only, not the origin of the March 1 deadline. It uses actual closing and the property zone; county 42101 is excluded and a missing county remains unresolved. Owner checking/confirmation remain required. No eligibility, tax-year or automatic reapplication conclusion is supplied. |
| Govinfo's actual 2025 CFR publication was available; attempted 2026 URLs returned errors, which do not prove publication status or absence of later amendments. | The official 2025 PDF edition of 49 CFR 71.4/71.5 supports the geographic inference that PA lies in Eastern time. The 67 county FIPS rows use the approved IANA mapping `America/New_York`, not a quoted CFR county list or fixed offset. Edition date October 1, 2025 is not a commencement date or a current independent check. Unknown counties/zones remain unknown. |
| Effective dates are provision-specific, not dates for an entire compiled page. | Agency/regulatory and resale dates follow the approved evidence register and retrieved amendment metadata. No source-note text is reproduced. Act 52 sections 25 and 44 establish January 1, 2014 for the state tax wording, not the origin of the 1% rate. Acts 133/93 and the underlying amended Act 99 support the resale-certificate context; they do not prove every municipal requirement or grant occupancy permission. |
| Contracts and municipal coverage remain outside this shared statewide candidate. | P1 contract Steps stay undated, even if reserved day counts are supplied. Escrow and resale review remain tasks. No 10/5/7 defaults, synthetic calendar, fee, waiver, wet/dry assertion or automatic attorney-review/option window is supplied. `localTopics` retains municipal disclosure gaps. |

Only the 1% **state** transfer component is supplied, rate-only, with a separately confirmed taxable base and estimated settlement-date selector. Joint liability remains explanatory; it is not encoded as statutory 50/50 liability. Bulletin IV.C supports the separate customary estimate allocation. Local components, zero decisions, exclusions and household in-use coverage remain RLT-42/43 work. The public sales context covers Allegheny County only; it is not a complete comps or statewide availability claim.

## Owner sequence — nothing is applied by this PR

1. Review the rights note, actual evidence, provision-specific dates and gaps above. Resolve rights before ingestion/import and confirm the deployment has the already-merged RULES readers and prerequisite schema. This PR has **no new SQL or deployment-order schema step**.
2. Before importing, use the existing **Sources** form at `/admin/state-rules` to pre-register each exact new `PA.public.*` source ID and URL from `1.json`, with the reviewed publisher, rights and permission notes. Set **90 days** for law/regulation and homestead sources; set the existing PDF page limit to **2** for each CFR PDF and **5** for Revenue Bulletin 2022-01; the CFPB guidance and sales catalog use the existing 30-day default. Later local sources use 30 days. The import format intentionally has no `intervalDays` field. Pre-registration matters: import preserves existing IDs but otherwise inserts at the database's 30-day default. Existing registration is insert-only; if one of these IDs is already present with the wrong interval, stop for a separately reviewed owner recovery rather than inventing an update command.
3. Inspect the offline dry-run, which loads no `.env`, connects to no database and calls no provider:

   ```sh
   env -u NODE_USE_SYSTEM_CA -u NODE_ENV -u DATABASE_URL \
     AI_GATEWAY_API_KEY= ANTHROPIC_API_KEY= FIRECRAWL_API_KEY= \
     RULES_LIVE_ENABLED=false RULES_AI_INITIAL_BUDGET_USD=0 RULES_AI_MONTHLY_BUDGET_USD=0 \
     npx tsx scripts/import-state-pack.ts data/state-packs/PA/1.json
   ```

4. The owner separately uses the existing read-only `--check-db` inspection and explicit `--apply --imported-by <account-id>` import with their explicit target, after rights/schema review. This task has not run either against a shared database. Do not run migrations, register sources or import automatically on deployment.
5. The owner independently checks exact candidate/evidence hashes under the existing approved checking/privacy/budget path, then explicitly confirms each eligible version. Checking remained off here; no passing result is manufactured for real rows. Source gaps and missing effective dates must be resolved before operative guidance. Re-review the Act 74 posting date before December 21. Keep all readiness entries pending until their separate evidence gates are met; PA readiness cannot open public signup or bypass other states or LAUNCH.

Normal source rechecks use the existing single scheduler. This candidate adds no cron, provider, budget, account, key, purchase or deployment.

A dated flood-notice candidate must pass the pack invariant in `pa-flood.test.ts`: its effective date is the later of December 21, 2026 and an evidenced official Department posting date. Add a non-synthetic posting citation and a joined `evidence.sources` record with `evidenceRole: "act74_posting"`, `postingDate`, status 200, raw response hash and exact snapshot hash. Generic flood guidance, enactment text and synthetic test evidence cannot satisfy it. The present candidate has no posting proof and retains a null date.

## Release 2: RLT-42 transfer-tax candidate and cited local gaps

`2.json` is the next strict import envelope; **`1.json` and its rule versions remain unchanged**. `2.evidence.json` is the new research/review sidecar, not an import, permission attestation or authority projection. Release 2 contains 37 unchecked rule versions, 48 fact declarations and 30 sources. AI coding agent Codex authored the additions outside the disabled RULES drafter; they are **not human-authored** and are not checked drafter output. Drafting and checking stayed off, with no model/provider calls and $0 spend. The owner must review each rule, independently check it and explicitly confirm the loaded version. All eight readiness entries remain pending, and actual household in-use coverage has **not been measured**.

Only `PA.tax.transfer` changes to version 2; all other release-1 rule content, including `PA.tax.liability` and its joint-liability explanation, is preserved. Its state component remains `PA.state.transfer`, 1%, with `liability: null`, its existing component-specific allocation and exactly `events.closingPlanned` as the effective-date selector. The only new attestation is `taxAttestations.paStateFamilyTransfer`: `eligible`, `ineligible` or `unknown`, confirmed by the title company. Actual Act 85 of 2012 section 10 supports the complete relationships, including stepparent/stepchild and child/grandchild spouses, and the one-year subsequent-transfer condition. Section 31(5) and July 2 approval establish the 2012 amendment date. Version 2 keeps January 1, 2014, the later material basis of its existing rate wording and that exclusion; neither 1988 nor retrieval dates are substituted. Unknown eligibility retains the ordinary state estimate with an unconfirmed possible reduction. First-time-buyer status alone waives nothing; the separate estate exception is not presumed to be a family transfer.

The only numeric local component is `PA.municipality.4210160000.transfer`: the certified Philadelphia ordinance's 3.578% city rate from July 1, 2025, at the exact county-subdivision scope. It uses the separately confirmed local taxable base and municipal allocation key. It has no automatic exemption and no invented statutory buyer/seller split. The existing Bulletin IV.C citation supports its separately labeled customary equal-allocation estimate. A state family attestation cannot waive this city line. Certified Bill 250211, physical pages 1–2, establishes the stated rate/date; its enactment record and physical page 3 supply passage/signature metadata, not invented law quotations. Later-current-law reconciliation and rights review remain pending. The city rate does **not** establish an additional school levy or a school zero.

### Local coverage is incomplete

**Pittsburgh City Finance lists 2% municipal; Allegheny recorder lists 3% municipal.** That exact official-source conflict remains unresolved. No rate is selected, combined or assigned an invented commencement date. Pittsburgh School District (`4219170`) and Baldwin-Whitehall School District (`4202970`) remain separate scoped tasks within Pittsburgh (`4200361000`), with no operative school rate. Collector guidance also lacks enacted component dates for Shaler; Radnor's combined local guidance lacks a confirmed municipal/school breakdown and dates. No neighboring row's date, page update, recorder transition, budget fiscal year or Census identifier establishes a levy.

The following are explanatory **task gaps**, never null-start taxes or zero assertions:

- `PA.municipality.4200361000.transfer-review` — Pittsburgh municipal conflict.
- `PA.school.unified.4219170.transfer-review` and `PA.school.unified.4202970.transfer-review` — distinct Pittsburgh-area school components.
- `PA.municipality.4200369584.transfer-review` and `PA.school.unified.4221200.transfer-review` — Shaler and Shaler Area school components.
- `PA.municipality.4204563264.transfer-review` and `PA.school.unified.4219920.transfer-review` — Radnor breakdown and school component.
- `PA.school.unified.4218990.transfer-review` — Philadelphia school/no-additional-school-tax decision not on file.

`coverage.taxes` has exactly two positive rows: state transfer and Philadelphia municipal transfer. It supplies no additional county, school, recording or excise zeros. New state review tasks are `PA.tax.family-review`, `PA.tax.local-authority` and `PA.tax.home-rule-review`. The last stays undated because the actual statutory commencement clause was not captured; unrelated amendment dates do not date subsection 2962(b). A statutory grant alone establishes no municipality's actual charter, district class, rate, commencement, split agreement or exemption. Section 2901(b) excludes first-class cities/counties; home-rule power is not inferred from Census LSADC/FUNCSTAT and is not Philadelphia authority.

The sidecar's `review.authorities` binds the sole numeric local rule to the certified ordinance as `special_statute`, with its cited rational ceiling `3578/100000`; `agreements` is empty. Cited gap tasks are the approved way to retain unsupported jurisdictions, not an exception to rate-cap review. The ordinary LTEA combined 1% limit, default taxing-body half rates and cited different-division agreement rule remain review invariants; a taxing-body split is not a buyer/seller allocation.

### Final research boundaries and owner handoff

The last bounded public-source pass added no operative local proof. DCED returned a selection form and `ReportViewerConfigurationError`, not rate rows. Baldwin-Whitehall's official budget link supplied a redirect, but its PDF target was not fetched. Pittsburgh School District's finance target was **not attempted** after the request cap; it is not described as blocked. A Pittsburgh government PDF route returned self-referential `ObjectMoved` HTML, not a PDF or verified Legistar referral. The possible 2017-1476 legislation is an **unretrieved lead**, not a reconciliation of the 2%/3% conflict. All response URLs, UTC times, statuses, raw hashes and these limits are recorded in `2.evidence.json`. Official explanatory guidance is research metadata only, not registered or quoted as enacted law.

Source rights remain **pending owner review before import**. New snapshots retain their actual statutory context; each citation is limited to at most 25 words. No editorial/source/authority notes, licensed text or household data are included. Raw HTTP hashes and pinned excerpt hashes are distinct. The sidecar joins each source to real successful response metadata and bounded complete-response research text sizes; no provider ingestion or independent check is claimed. Full Title 23 and the full Tax Reform Code remain research-only and are not new registered sources.

Use the existing owner Sources workflow to pre-register new law-source IDs with **90-day** intervals: `PA.public.state-family-transfer`, `PA.public.local-transfer-authority`, `PA.public.local-transfer-authority-effective`, `PA.public.school-transfer-authority`, `PA.public.home-rule-authority` and `PA.public.home-rule-scope`. Register the certified local ordinance source `PA.public.philadelphia-transfer` with **30 days** and a **3-page** PDF limit. No interval fields are invented in the import envelope. Resolve rights and any pre-existing registration mismatch through the established reviewed owner workflow.

The existing offline dry-run can inspect this candidate without a database or provider:

```sh
env -u NODE_USE_SYSTEM_CA -u NODE_ENV -u DATABASE_URL \
  AI_GATEWAY_API_KEY= ANTHROPIC_API_KEY= FIRECRAWL_API_KEY= \
  RULES_LIVE_ENABLED=false RULES_AI_INITIAL_BUDGET_USD=0 RULES_AI_MONTHLY_BUDGET_USD=0 \
  npx tsx scripts/import-state-pack.ts data/state-packs/PA/2.json
```

No schema change, automatic import, source registration, live call or deployment is performed here. The owner still measures actual in-use municipalities/districts with the separately reviewed read-only report, resolves gaps/conflicts/rights, reviews the target and dry-run, imports explicitly, independently checks and confirms. Empty inventory cannot pass, and a file, merge or import grants no confirmation or readiness.

### Owner-run inventory report

The default command is disconnected and prints `measured: false`, `reason: "not_measured"` and pending readiness, even when `DATABASE_URL` is configured:

```sh
node --import tsx scripts/state-rules/coverage-report.ts
```

After reviewing the target, the owner may supply their explicit `DATABASE_URL` and opt into the read-only snapshot:

```sh
node --import tsx scripts/state-rules/coverage-report.ts --read-db
```

The script loads no `.env` file and performs no import, source fetch, repair or write. It includes all saved-home statuses and under-contract Deals, rejects stale address-key geography and deleted-home snapshots, and outputs only geographic keys, sanitized public labels, counts and missing evidence. Addresses and private search, home, Deal and user identifiers stay off the output. Do not commit actual household inventory or include it in public PR evidence. This work exercised the connected mode only against isolated local fixtures; it did not measure the shared inventory.

Coverage is an evidence inventory at the report's date, not a transaction estimate: no taxable base, planned closing or allocation is invented. Current checked rule versions and current cited zero decisions are required; unchecked, changed, expired and absent evidence leave gaps. The report reuses the calculator's national scopes and version selection and RULES 36c's local-topic check. Missing coverage sorts before evidence needing re-review. `complete` describes only that nonempty measured inventory's coverage and cannot attest readiness; the report always labels readiness pending. Resolve every missing scope and actual in-use candidate, perform owner review/check/confirmation and satisfy the separate readiness gates before any attestation.
